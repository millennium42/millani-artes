use super::{
    create_fixed_from_request_for, create_variable_from_request_for,
    generate_variable_from_request_for, initialize_recurrence_setup_at,
    list_recurrence_period_from_request_for, mark_overdue_from_request_for, pay_from_request_for,
    supply_amount_from_request_for, RecurrencePeriodWire,
};
use crate::infrastructure::{account_setup, AppDatabaseWriteLock};
use millani_artes::database;
use std::path::{Path, PathBuf};
#[cfg(target_os = "windows")]
use std::sync::atomic::AtomicBool;
use std::sync::atomic::{AtomicU64, Ordering};
#[cfg(target_os = "windows")]
use std::sync::{mpsc, Arc};
#[cfg(target_os = "windows")]
use std::time::{Duration, Instant};

const ACCOUNT_ID: [u8; 16] = [6; 16];
static NEXT_DIRECTORY: AtomicU64 = AtomicU64::new(1);

struct TestDirectory(PathBuf);

impl TestDirectory {
    fn new() -> Self {
        let path = std::env::temp_dir().join(format!(
            "millani-ui012-{}-{}",
            std::process::id(),
            NEXT_DIRECTORY.fetch_add(1, Ordering::Relaxed)
        ));
        assert!(!path.exists(), "UI012_TEST_DIRECTORY_ALREADY_EXISTS");
        std::fs::create_dir(&path).expect("UI012_TEST_DIRECTORY_CREATE_FAILED");
        Self(path)
    }

    fn data_path(&self) -> PathBuf {
        self.0.join("app-data")
    }
}

impl Drop for TestDirectory {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn setup() -> (TestDirectory, PathBuf, super::RecurrenceSetupState) {
    let directory = TestDirectory::new();
    let data_path = directory.data_path();
    let connection =
        account_setup::initialize_database_at(&data_path).expect("UI012_DATABASE_INIT_FAILED");
    connection
        .execute(
            "INSERT INTO main.accounts (id,name,account_type,initial_balance_cents) VALUES (?1,'Conta sintética','cash',50000)",
            [ACCOUNT_ID.as_slice()],
        )
        .expect("UI012_ACCOUNT_SEED_FAILED");
    drop(connection);
    let state = initialize_recurrence_setup_at(&data_path).expect("UI012_STATE_INIT_FAILED");
    (directory, data_path, state)
}

macro_rules! ipc_body {
    ($($key:literal => $value:expr),* $(,)?) => {{
        let mut body = tauri::ipc::InvokeBody::Json(Default::default());
        let tauri::ipc::InvokeBody::Json(arguments) = &mut body else {
            unreachable!("UI012_JSON_BODY_EXPECTED");
        };
        $(arguments[$key] = ($value).into();)*
        body
    }};
}

fn list(
    state: &super::RecurrenceSetupState,
    write_lock: &AppDatabaseWriteLock,
    year: u16,
    month: u8,
) -> Vec<RecurrencePeriodWire> {
    list_recurrence_period_from_request_for(
        state,
        write_lock,
        &ipc_body!("periodYear" => year, "periodMonth" => month),
    )
    .expect("UI012_LIST_FAILED")
}

fn counts(path: &Path) -> (i64, i64, i64) {
    let connection = database::open_database(&path.join("millani-artes.sqlite3"))
        .expect("UI012_DATABASE_REOPEN_FAILED");
    let count = |table: &str| {
        connection
            .query_row(&format!("SELECT COUNT(*) FROM main.{table}"), [], |row| {
                row.get(0)
            })
            .expect("UI012_TABLE_COUNT_FAILED")
    };
    (
        count("recurrences"),
        count("recurrence_obligations"),
        count("audit_event"),
    )
}

#[test]
fn creates_fixed_and_variable_first_obligations_and_projects_selected_period() {
    let (_directory, data_path, state) = setup();
    let write_lock = AppDatabaseWriteLock::default();

    create_fixed_from_request_for(
        &state,
        &write_lock,
        &ipc_body!(
            "name" => "Aluguel",
            "amountCents" => "125000",
            "context" => "home",
            "dueDay" => 31_i64,
            "periodYear" => 2026_i64,
            "periodMonth" => 2_i64
        ),
    )
    .expect("UI012_FIXED_CREATE_FAILED");
    create_variable_from_request_for(
        &state,
        &write_lock,
        &ipc_body!(
            "name" => "Energia",
            "context" => "factory",
            "dueDay" => 5_i64,
            "periodYear" => 2026_i64,
            "periodMonth" => 2_i64
        ),
    )
    .expect("UI012_VARIABLE_CREATE_FAILED");

    let rows = list(&state, &write_lock, 2026, 2);
    assert_eq!(rows.len(), 2);
    let fixed = rows.iter().find(|row| row.1 == "Aluguel").unwrap();
    assert_eq!(fixed.2, "fixed");
    assert_eq!(fixed.3.as_deref(), Some("125000"));
    assert_eq!(fixed.8.as_deref(), Some("payable"));
    assert_eq!(fixed.9.as_deref(), Some("125000"));
    let variable = rows.iter().find(|row| row.1 == "Energia").unwrap();
    assert_eq!(variable.2, "variable");
    assert_eq!(variable.3, None);
    assert_eq!(variable.8.as_deref(), Some("awaiting_value"));
    assert_eq!(variable.9, None);
    assert!(list(&state, &write_lock, 2026, 3)
        .iter()
        .all(|row| row.6.is_none()));
    assert_eq!(counts(&data_path), (2, 2, 2));
}

#[test]
fn variable_obligation_transitions_to_overdue_and_paid_once() {
    let (_directory, data_path, state) = setup();
    let write_lock = AppDatabaseWriteLock::default();
    create_variable_from_request_for(
        &state,
        &write_lock,
        &ipc_body!(
            "name" => "Energia",
            "context" => "factory",
            "dueDay" => 1_i64,
            "periodYear" => 2020_i64,
            "periodMonth" => 1_i64
        ),
    )
    .expect("UI012_VARIABLE_CREATE_FAILED");
    let row = list(&state, &write_lock, 2020, 1).remove(0);
    let obligation_id = row.6.expect("UI012_OBLIGATION_MISSING");

    supply_amount_from_request_for(
        &state,
        &write_lock,
        &ipc_body!("obligationId" => obligation_id.clone(), "amountCents" => "4250"),
    )
    .expect("UI012_AMOUNT_FAILED");
    mark_overdue_from_request_for(
        &state,
        &write_lock,
        &ipc_body!("obligationId" => obligation_id.clone()),
    )
    .expect("UI012_OVERDUE_FAILED");
    assert_eq!(
        list(&state, &write_lock, 2020, 1)[0].8.as_deref(),
        Some("overdue")
    );
    pay_from_request_for(
        &state,
        &write_lock,
        &ipc_body!(
            "obligationId" => obligation_id.clone(),
            "accountId" => ACCOUNT_ID.to_vec()
        ),
    )
    .expect("UI012_PAYMENT_FAILED");
    assert_eq!(
        list(&state, &write_lock, 2020, 1)[0].8.as_deref(),
        Some("paid")
    );
    assert_eq!(counts(&data_path), (1, 1, 4));
    assert_eq!(
        pay_from_request_for(
            &state,
            &write_lock,
            &ipc_body!(
                "obligationId" => obligation_id.clone(),
                "accountId" => ACCOUNT_ID.to_vec()
            )
        ),
        Err("OBLIGATION_NOT_PAYABLE")
    );
    assert_eq!(counts(&data_path), (1, 1, 4));
    let connection = database::open_database(&data_path.join("millani-artes.sqlite3"))
        .expect("UI012_READBACK_OPEN_FAILED");
    let (account_id, amount, context): (Vec<u8>, i64, String) = connection
        .query_row(
            "SELECT m.account_id,m.amount_cents,m.context
             FROM main.movements m
             JOIN main.recurrence_obligations o ON o.movement_id=m.id
             WHERE o.id=?1 AND m.kind='exit'",
            [obligation_id.as_slice()],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .expect("UI012_PAYMENT_MOVEMENT_MISSING");
    assert_eq!(account_id, ACCOUNT_ID);
    assert_eq!(amount, 4250);
    assert_eq!(context, "factory");
}

#[test]
fn poisoned_shared_lock_returns_static_error_without_writing() {
    let (_directory, data_path, state) = setup();
    let write_lock = std::sync::Arc::new(AppDatabaseWriteLock::default());
    let lock_to_poison = std::sync::Arc::clone(&write_lock);
    let _ = std::thread::spawn(move || {
        let _guard = lock_to_poison.lock().unwrap();
        panic!("UI012_POISON_SHARED_LOCK");
    })
    .join();

    assert_eq!(
        create_variable_from_request_for(
            &state,
            &write_lock,
            &ipc_body!(
                "name" => "Condomínio",
                "context" => "home",
                "dueDay" => 5_i64,
                "periodYear" => 2026_i64,
                "periodMonth" => 1_i64
            )
        ),
        Err("RECURRENCE_WRITE_FAILED")
    );
    assert_eq!(counts(&data_path), (0, 0, 0));
}

#[test]
fn exact_parser_rejects_extra_keys_and_noncanonical_amount_without_writes() {
    let (_directory, data_path, state) = setup();
    let write_lock = AppDatabaseWriteLock::default();
    assert_eq!(
        create_fixed_from_request_for(
            &state,
            &write_lock,
            &ipc_body!(
                "name" => "Água",
                "amountCents" => "0001",
                "context" => "home",
                "dueDay" => 1_i64,
                "periodYear" => 2026_i64,
                "periodMonth" => 1_i64,
                "unexpected" => true
            )
        ),
        Err("RECURRENCE_INVALID")
    );
    assert_eq!(
        create_variable_from_request_for(
            &state,
            &write_lock,
            &ipc_body!(
                "name" => "Água",
                "context" => "home",
                "dueDay" => 1_i64,
                "periodYear" => 2026_i64,
                "periodMonth" => 1_i64,
                "amountCents" => "1"
            )
        ),
        Err("RECURRENCE_INVALID")
    );
    assert_eq!(counts(&data_path), (0, 0, 0));
}

#[test]
fn duplicate_generation_is_rejected_without_a_second_obligation() {
    let (_directory, data_path, state) = setup();
    let write_lock = AppDatabaseWriteLock::default();
    create_variable_from_request_for(
        &state,
        &write_lock,
        &ipc_body!(
            "name" => "Internet",
            "context" => "home",
            "dueDay" => 5_i64,
            "periodYear" => 2026_i64,
            "periodMonth" => 1_i64
        ),
    )
    .expect("UI012_VARIABLE_CREATE_FAILED");
    let recurrence_id = list(&state, &write_lock, 2026, 1)[0].0.clone();
    assert_eq!(
        generate_variable_from_request_for(
            &state,
            &write_lock,
            &ipc_body!(
                "recurrenceId" => recurrence_id,
                "periodYear" => 2026_i64,
                "periodMonth" => 1_i64
            )
        ),
        Err("RECURRENCE_WRITE_FAILED")
    );
    assert_eq!(counts(&data_path), (1, 1, 1));
}

#[cfg(target_os = "windows")]
#[test]
#[ignore = "Requires Windows WebView2 and production assets; hidden functional test, no visual inspection"]
fn native_recurrences_form_creates_and_pays_through_ipc_and_sqlite() {
    let (directory, data_path, recurrence_state) = setup();
    let account_store = account_setup::initialize_account_store_at(&data_path)
        .expect("UI012_ACCOUNT_STATE_INIT_FAILED");
    let account_state = account_setup::AccountSetupState::new(account_store, data_path.clone());
    let sale_store = crate::infrastructure::sale_setup::initialize_sale_store_at(&data_path)
        .expect("UI012_SALE_STATE_INIT_FAILED");
    let sale_state =
        crate::infrastructure::sale_setup::SaleSetupState::new(sale_store, data_path.clone());
    let receivable_store =
        crate::infrastructure::receivable_setup::initialize_receivable_receipt_store_at(&data_path)
            .expect("UI012_RECEIVABLE_STATE_INIT_FAILED");
    let receivable_reader = account_setup::initialize_database_at(&data_path)
        .expect("UI012_RECEIVABLE_READER_INIT_FAILED");
    let receivable_state = crate::infrastructure::receivable_setup::ReceivableSetupState::new(
        receivable_store,
        receivable_reader,
        data_path.clone(),
    );
    let profile_path = directory.0.join("webview-profile");
    assert!(
        !profile_path.exists(),
        "UI012_WEBVIEW_PROFILE_ALREADY_EXISTS"
    );

    let mut context: tauri::Context<tauri::Wry> = tauri::generate_context!();
    let mut windows = std::mem::take(&mut context.config_mut().app.windows);
    assert_eq!(windows.len(), 1, "UI012_MAIN_WINDOW_CONFIG_MISSING");
    let window_config = windows.remove(0);
    let injected = Arc::new(AtomicBool::new(false));
    let page_injected = Arc::clone(&injected);
    let app = tauri::Builder::default()
        .any_thread()
        .manage(AppDatabaseWriteLock::default())
        .manage(account_state)
        .manage(sale_state)
        .manage(receivable_state)
        .manage(recurrence_state)
        .invoke_handler(tauri::generate_handler![
            crate::infrastructure::entry_setup::list_accounts,
            crate::infrastructure::sale_setup::list_sale_catalog,
            crate::infrastructure::receivable_setup::list_open_receivables,
            crate::infrastructure::receivable_setup::record_receivable_receipt,
            super::list_recurrence_period,
            super::create_fixed_recurrence,
            super::create_variable_recurrence,
            super::generate_fixed_obligation,
            super::generate_variable_obligation,
            super::supply_obligation_amount,
            super::mark_obligation_overdue,
            super::pay_recurrence
        ])
        .setup(move |app| {
            tauri::WebviewWindowBuilder::from_config(app, &window_config)?
                .visible(false)
                .skip_taskbar(true)
                .data_directory(profile_path)
                .on_page_load(move |webview, payload| {
                    if payload.event() == tauri::webview::PageLoadEvent::Finished
                        && !page_injected.swap(true, Ordering::SeqCst)
                    {
                        webview
                            .eval(
                                r#"(async () => {
                                  const deadline = Date.now() + 15000;
                                  const waitFor = async (selector, predicate = () => true) => {
                                    while (Date.now() < deadline) {
                                      const element = [...document.querySelectorAll(selector)].find(predicate);
                                      if (element) return element;
                                      await new Promise(resolve => setTimeout(resolve, 25));
                                    }
                                    throw new Error('UI012_ELEMENT_TIMEOUT');
                                  };
                                  const setValue = (selector, value) => {
                                    const element = document.querySelector(selector);
                                    const prototype = element instanceof HTMLSelectElement
                                      ? HTMLSelectElement.prototype
                                      : HTMLInputElement.prototype;
                                    Object.getOwnPropertyDescriptor(prototype, 'value').set.call(element, value);
                                    element.dispatchEvent(new Event(
                                      element instanceof HTMLSelectElement ? 'change' : 'input',
                                      { bubbles: true }
                                    ));
                                  };
                                  await waitFor('#recurrence-account option[value="6,6,6,6,6,6,6,6,6,6,6,6,6,6,6,6"]');
                                  await waitFor('p', element => element.textContent.includes('Nenhuma recorrência cadastrada.'));
                                  setValue('#recurrence-account', '6,6,6,6,6,6,6,6,6,6,6,6,6,6,6,6');
                                  setValue('#recurrence-name', 'Aluguel sintético');
                                  setValue('#recurrence-amount', '12,50');
                                  setValue('#recurrence-context', 'home');
                                  document.querySelector('#recurrence-due-day').form.requestSubmit();
                                  const pay = await waitFor('button', element => element.textContent.trim() === 'Pagar Aluguel sintético');
                                  pay.click();
                                })();"#,
                            )
                            .expect("UI012_NATIVE_SCRIPT_INJECTION_FAILED");
                    }
                })
                .build()?;
            Ok(())
        })
        .build(context)
        .expect("UI012_NATIVE_TAURI_BUILD_FAILED");

    let app_handle = app.handle().clone();
    let observed_data_path = data_path.clone();
    let (finished_tx, finished_rx) = mpsc::channel::<Result<(), String>>();
    let monitor = std::thread::spawn(move || {
        let deadline = Instant::now() + Duration::from_secs(45);
        loop {
            let completed =
                database::open_database(&observed_data_path.join("millani-artes.sqlite3"))
                    .ok()
                    .and_then(|connection| {
                        connection
                            .query_row(
                                "SELECT COUNT(*) FROM main.recurrences r
                         JOIN main.recurrence_obligations o ON o.recurrence_id=r.id
                         JOIN main.movements m ON m.id=o.movement_id
                         WHERE r.name='Aluguel sintético' AND r.kind='fixed'
                           AND r.amount_cents=1250 AND o.state='paid'
                           AND o.amount_cents=1250 AND m.kind='exit'
                           AND m.account_id=?1 AND m.amount_cents=1250 AND m.context='home'",
                                [ACCOUNT_ID.as_slice()],
                                |row| row.get::<_, i64>(0),
                            )
                            .ok()
                    })
                    .unwrap_or_default()
                    == 1;
            if completed {
                let _ = finished_tx.send(Ok(()));
                app_handle.exit(0);
                return;
            }
            if Instant::now() >= deadline {
                let snapshot = database::open_database(
                    &observed_data_path.join("millani-artes.sqlite3"),
                )
                .ok()
                .and_then(|connection| {
                    connection
                        .query_row(
                            "SELECT (SELECT COUNT(*) FROM main.recurrences),
                                    (SELECT COUNT(*) FROM main.recurrence_obligations),
                                    (SELECT COALESCE(group_concat(state, ','), 'none')
                                     FROM main.recurrence_obligations),
                                    (SELECT COUNT(*) FROM main.movements)",
                            [],
                            |row| {
                                Ok((
                                    row.get::<_, i64>(0)?,
                                    row.get::<_, i64>(1)?,
                                    row.get::<_, String>(2)?,
                                    row.get::<_, i64>(3)?,
                                ))
                            },
                        )
                        .ok()
                })
                .map(|(rules, obligations, states, movements)| {
                    format!(
                        "recurrences={rules}, obligations={obligations}, states={states}, movements={movements}"
                    )
                })
                .unwrap_or_else(|| "database unavailable".to_owned());
                let _ = finished_tx.send(Err(snapshot));
                app_handle.exit(1);
                return;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
    });

    let exit_code = app.run_return(|_, _| {});
    let result = finished_rx
        .recv_timeout(Duration::from_secs(2))
        .expect("UI012_NATIVE_MONITOR_TIMEOUT");
    monitor.join().expect("UI012_NATIVE_MONITOR_PANICKED");
    assert!(
        result.is_ok(),
        "UI012_NATIVE_PAYMENT_FAILED: {}",
        result.err().unwrap_or_default()
    );
    assert_eq!(exit_code, 0, "UI012_NATIVE_APP_EXIT_FAILED");
    assert_eq!(counts(&data_path), (1, 1, 2));
    let connection = database::open_database(&data_path.join("millani-artes.sqlite3"))
        .expect("UI012_NATIVE_READBACK_OPEN_FAILED");
    let movement_count = connection
        .query_row("SELECT COUNT(*) FROM main.movements", [], |row| {
            row.get::<_, i64>(0)
        })
        .expect("UI012_NATIVE_MOVEMENT_COUNT_FAILED");
    assert_eq!(movement_count, 1);
}
