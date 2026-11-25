use super::{
    initialize_receivable_receipt_store_at, list_open_receivables_for,
    record_receivable_receipt_from_request_for, ReceivableSetupState,
};
use crate::infrastructure::{account_setup, AppDatabaseWriteLock};
use millani_artes::database;
use rusqlite::Connection;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc;
use std::sync::Arc;
use std::time::{Duration, Instant};

const ACCOUNT_ID: [u8; 16] = [1; 16];
const CUSTOMER_ID: [u8; 16] = [2; 16];
const SALE_ID: [u8; 16] = [3; 16];
const RECEIVABLE_ID: [u8; 16] = [4; 16];

static NEXT_DIRECTORY: AtomicU64 = AtomicU64::new(1);

struct TestDirectory(PathBuf);

impl TestDirectory {
    fn new() -> Self {
        let path = std::env::temp_dir().join(format!(
            "millani-ui011-{}-{}",
            std::process::id(),
            NEXT_DIRECTORY.fetch_add(1, Ordering::Relaxed)
        ));
        assert!(!path.exists(), "UI011_TEST_DIRECTORY_ALREADY_EXISTS");
        std::fs::create_dir(&path).expect("UI011_TEST_DIRECTORY_CREATE_FAILED");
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

fn seed(connection: &Connection) {
    connection
        .execute(
            "INSERT INTO main.accounts (id,name,account_type,initial_balance_cents) VALUES (?1,'Conta sintética','cash',100)",
            [ACCOUNT_ID.as_slice()],
        )
        .expect("UI011_ACCOUNT_SEED_FAILED");
    connection
        .execute(
            "INSERT INTO main.customers (id,name,phone) VALUES (?1,'Cliente sintético','(11) 91234-5678')",
            [CUSTOMER_ID.as_slice()],
        )
        .expect("UI011_CUSTOMER_SEED_FAILED");
    connection
        .execute(
            "INSERT INTO main.sales (id,status) VALUES (?1,'finalized')",
            [SALE_ID.as_slice()],
        )
        .expect("UI011_SALE_SEED_FAILED");
    connection
        .execute(
            "INSERT INTO main.receivables (id,sale_id,amount_cents,customer_id,due_at_ms) VALUES (?1,?2,3000,?3,1800000000000)",
            rusqlite::params![RECEIVABLE_ID.as_slice(), SALE_ID.as_slice(), CUSTOMER_ID.as_slice()],
        )
        .expect("UI011_RECEIVABLE_SEED_FAILED");
}

fn setup() -> (TestDirectory, PathBuf, ReceivableSetupState) {
    let directory = TestDirectory::new();
    let data_path = directory.data_path();
    let connection =
        account_setup::initialize_database_at(&data_path).expect("UI011_DATABASE_INIT_FAILED");
    seed(&connection);
    drop(connection);

    let store = initialize_receivable_receipt_store_at(&data_path)
        .expect("UI011_RECEIPT_STORE_INIT_FAILED");
    let reader =
        account_setup::initialize_database_at(&data_path).expect("UI011_READER_INIT_FAILED");
    let state = ReceivableSetupState::new(store, reader, data_path.clone());
    (directory, data_path, state)
}

fn body(
    receivable_id: &[u8; 16],
    account_id: &[u8; 16],
    amount_cents: &str,
    context: &str,
) -> tauri::ipc::InvokeBody {
    let mut body = tauri::ipc::InvokeBody::Json(Default::default());
    let tauri::ipc::InvokeBody::Json(arguments) = &mut body else {
        unreachable!("UI011_JSON_BODY_EXPECTED");
    };
    arguments["receivableId"] = receivable_id.to_vec().into();
    arguments["accountId"] = account_id.to_vec().into();
    arguments["amountCents"] = amount_cents.into();
    arguments["context"] = context.into();
    body
}

fn counts(path: &Path) -> (i64, i64, i64) {
    let connection = database::open_database(&path.join("millani-artes.sqlite3"))
        .expect("UI011_DATABASE_REOPEN_FAILED");
    let count = |table: &str| {
        connection
            .query_row(&format!("SELECT COUNT(*) FROM main.{table}"), [], |row| {
                row.get(0)
            })
            .expect("UI011_TABLE_COUNT_FAILED")
    };
    (count("receipts"), count("movements"), count("audit_event"))
}

#[test]
fn lists_only_open_finalized_receivables_with_minimal_customer_data() {
    let (_directory, data_path, state) = setup();
    let write_lock = AppDatabaseWriteLock::default();
    let connection = database::open_database(&data_path.join("millani-artes.sqlite3"))
        .expect("UI011_DATABASE_REOPEN_FAILED");
    connection
        .execute(
            "INSERT INTO main.sales (id,status) VALUES (?1,'open')",
            [[5_u8; 16].as_slice()],
        )
        .expect("UI011_OPEN_SALE_SEED_FAILED");
    connection
        .execute(
            "INSERT INTO main.receivables (id,sale_id,amount_cents,customer_id,due_at_ms) VALUES (?1,?2,900,?3,1800000000001)",
            rusqlite::params![[6_u8; 16].as_slice(), [5_u8; 16].as_slice(), CUSTOMER_ID.as_slice()],
        )
        .expect("UI011_OPEN_RECEIVABLE_SEED_FAILED");
    connection
        .execute(
            "INSERT INTO main.sale_items (id,sale_id,position,product_id,description,quantity,unit_price_cents,discount_cents,total_cents) VALUES (?1,?2,0,NULL,'Item sintético',1,500,0,500)",
            rusqlite::params![[7_u8; 16].as_slice(), SALE_ID.as_slice()],
        )
        .expect("UI011_RETURN_SALE_ITEM_SEED_FAILED");
    connection
        .execute(
            "INSERT INTO main.sale_return_items (id,sale_item_id,quantity,return_amount_cents,debt_reduction_cents) VALUES (?1,?2,1,500,500)",
            rusqlite::params![[8_u8; 16].as_slice(), [7_u8; 16].as_slice()],
        )
        .expect("UI011_RETURN_SEED_FAILED");

    assert_eq!(
        list_open_receivables_for(&state, &write_lock).expect("UI011_OPEN_LIST_FAILED"),
        vec![(
            RECEIVABLE_ID.to_vec(),
            SALE_ID.to_vec(),
            "Cliente sintético".to_owned(),
            "1800000000000".to_owned(),
            "2500".to_owned(),
        )]
    );
    assert_eq!(counts(&data_path), (0, 0, 0));
}

#[test]
fn records_partial_and_final_receipts_then_hides_the_settled_due() {
    let (_directory, data_path, state) = setup();
    let write_lock = AppDatabaseWriteLock::default();

    record_receivable_receipt_from_request_for(
        &state,
        &write_lock,
        &body(&RECEIVABLE_ID, &ACCOUNT_ID, "1000", "factory"),
    )
    .expect("UI011_PARTIAL_RECEIPT_FAILED");
    assert_eq!(
        list_open_receivables_for(&state, &write_lock).unwrap()[0].4,
        "2000"
    );

    record_receivable_receipt_from_request_for(
        &state,
        &write_lock,
        &body(&RECEIVABLE_ID, &ACCOUNT_ID, "2000", "home"),
    )
    .expect("UI011_FINAL_RECEIPT_FAILED");
    assert!(list_open_receivables_for(&state, &write_lock)
        .expect("UI011_CLOSED_LIST_FAILED")
        .is_empty());
    assert_eq!(counts(&data_path), (2, 2, 4));

    let connection = database::open_database(&data_path.join("millani-artes.sqlite3"))
        .expect("UI011_FINAL_REOPEN_FAILED");
    let contexts: Vec<(String, Vec<u8>)> = {
        let mut statement = connection
            .prepare("SELECT context,account_id FROM main.receipts ORDER BY rowid")
            .expect("UI011_RECEIPTS_QUERY_FAILED");
        statement
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
            .expect("UI011_RECEIPTS_QUERY_MAP_FAILED")
            .collect::<Result<_, _>>()
            .expect("UI011_RECEIPTS_COLLECT_FAILED")
    };
    assert_eq!(
        contexts,
        vec![
            ("factory".to_owned(), ACCOUNT_ID.to_vec()),
            ("home".to_owned(), ACCOUNT_ID.to_vec())
        ]
    );
}

#[test]
fn rejects_extra_or_noncanonical_input_and_overpayment_without_writes() {
    let (_directory, data_path, state) = setup();
    let write_lock = AppDatabaseWriteLock::default();
    let mut extra = body(&RECEIVABLE_ID, &ACCOUNT_ID, "1000", "factory");
    let tauri::ipc::InvokeBody::Json(arguments) = &mut extra else {
        unreachable!("UI011_JSON_BODY_EXPECTED");
    };
    arguments["private"] = "not accepted".into();
    assert_eq!(
        record_receivable_receipt_from_request_for(&state, &write_lock, &extra),
        Err("RECEIPT_INVALID")
    );
    assert_eq!(
        record_receivable_receipt_from_request_for(
            &state,
            &write_lock,
            &body(&RECEIVABLE_ID, &ACCOUNT_ID, "01", "factory")
        ),
        Err("RECEIPT_INVALID")
    );
    assert_eq!(
        record_receivable_receipt_from_request_for(
            &state,
            &write_lock,
            &body(&RECEIVABLE_ID, &ACCOUNT_ID, "3001", "factory")
        ),
        Err("RECEIPT_EXCEEDS_DUE")
    );
    assert_eq!(counts(&data_path), (0, 0, 0));
}

#[test]
fn audit_failure_rolls_back_and_recovers_for_retry() {
    let (_directory, data_path, state) = setup();
    let write_lock = AppDatabaseWriteLock::default();
    let connection = database::open_database(&data_path.join("millani-artes.sqlite3"))
        .expect("UI011_DATABASE_OPEN_FAILED");
    connection
        .execute_batch(
            "CREATE TRIGGER reject_receipt_audit BEFORE INSERT ON main.audit_event
             WHEN NEW.operation = 'receivable_receipt_create'
             BEGIN SELECT RAISE(ABORT, 'synthetic'); END;",
        )
        .expect("UI011_TRIGGER_CREATE_FAILED");

    assert_eq!(
        record_receivable_receipt_from_request_for(
            &state,
            &write_lock,
            &body(&RECEIVABLE_ID, &ACCOUNT_ID, "1000", "home")
        ),
        Err("RECEIPT_FAILED")
    );
    assert_eq!(counts(&data_path), (0, 0, 0));
    let connection = database::open_database(&data_path.join("millani-artes.sqlite3"))
        .expect("UI011_DATABASE_REOPEN_FAILED");
    connection
        .execute_batch("DROP TRIGGER main.reject_receipt_audit;")
        .expect("UI011_TRIGGER_DROP_FAILED");

    record_receivable_receipt_from_request_for(
        &state,
        &write_lock,
        &body(&RECEIVABLE_ID, &ACCOUNT_ID, "1000", "home"),
    )
    .expect("UI011_RETRY_FAILED");
    assert_eq!(counts(&data_path), (1, 1, 2));
}

#[test]
fn poisoned_write_lock_fails_without_writing() {
    let (_directory, data_path, state) = setup();
    let write_lock = Arc::new(AppDatabaseWriteLock::default());
    let poison_lock = Arc::clone(&write_lock);
    let _ = std::thread::spawn(move || {
        let _guard = poison_lock.lock().expect("UI011_LOCK_FAILED");
        panic!("UI011_SYNTHETIC_LOCK_POISON");
    })
    .join();

    assert_eq!(
        record_receivable_receipt_from_request_for(
            &state,
            &write_lock,
            &body(&RECEIVABLE_ID, &ACCOUNT_ID, "1000", "home")
        ),
        Err("RECEIPT_FAILED")
    );
    assert_eq!(counts(&data_path), (0, 0, 0));
}

#[cfg(target_os = "windows")]
#[test]
#[ignore = "Requires Windows WebView2 and production assets; hidden functional test, no visual inspection"]
fn native_receivables_form_records_through_ipc_and_sqlite() {
    let (directory, data_path, receivable_state) = setup();
    let account_store = account_setup::initialize_account_store_at(&data_path)
        .expect("UI011_ACCOUNT_STATE_INIT_FAILED");
    let account_state = account_setup::AccountSetupState::new(account_store, data_path.clone());
    let sale_store = crate::infrastructure::sale_setup::initialize_sale_store_at(&data_path)
        .expect("UI011_SALE_STATE_INIT_FAILED");
    let sale_state =
        crate::infrastructure::sale_setup::SaleSetupState::new(sale_store, data_path.clone());
    let profile_path = directory.0.join("webview-profile");
    assert!(
        !profile_path.exists(),
        "UI011_WEBVIEW_PROFILE_ALREADY_EXISTS"
    );

    let mut context: tauri::Context<tauri::Wry> = tauri::generate_context!();
    let mut windows = std::mem::take(&mut context.config_mut().app.windows);
    assert_eq!(windows.len(), 1, "UI011_MAIN_WINDOW_CONFIG_MISSING");
    let window_config = windows.remove(0);
    let injected = Arc::new(AtomicBool::new(false));
    let page_injected = Arc::clone(&injected);
    let app = tauri::Builder::default()
        .any_thread()
        .manage(AppDatabaseWriteLock::default())
        .manage(account_state)
        .manage(sale_state)
        .manage(receivable_state)
        .invoke_handler(tauri::generate_handler![
            crate::infrastructure::entry_setup::list_accounts,
            crate::infrastructure::sale_setup::list_sale_catalog,
            crate::infrastructure::receivable_setup::list_open_receivables,
            crate::infrastructure::receivable_setup::record_receivable_receipt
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
                                      const element = document.querySelector(selector);
                                      if (element && predicate(element)) return element;
                                      await new Promise(resolve => setTimeout(resolve, 25));
                                    }
                                    throw new Error('UI011_ELEMENT_TIMEOUT');
                                  };
                                  const setValue = (element, value) => {
                                    const prototype = element instanceof HTMLSelectElement
                                      ? HTMLSelectElement.prototype
                                      : HTMLInputElement.prototype;
                                    Object.getOwnPropertyDescriptor(prototype, 'value').set.call(element, value);
                                    element.dispatchEvent(new Event(
                                      element instanceof HTMLSelectElement ? 'change' : 'input',
                                      { bubbles: true }
                                    ));
                                  };
                                  const account = await waitFor(
                                    '#receipt-account option[value]:not([value=""])'
                                  );
                                  await waitFor('input[name="receivableId"]:checked');
                                  const accountSelect = document.querySelector('#receipt-account');
                                  setValue(accountSelect, account.value);
                                  setValue(document.querySelector('#receipt-amount'), '10,00');
                                  setValue(document.querySelector('#receipt-context'), 'factory');
                                  await new Promise(resolve => setTimeout(resolve, 100));
                                  document.querySelector('#receipt-amount').form.requestSubmit();
                                })().catch(error => { window.__ui011NativeError = String(error); });"#,
                            )
                            .expect("UI011_NATIVE_SCRIPT_INJECTION_FAILED");
                    }
                })
                .build()?;
            Ok(())
        })
        .build(context)
        .expect("UI011_NATIVE_TAURI_BUILD_FAILED");

    let app_handle = app.handle().clone();
    let observed_data_path = data_path.clone();
    let (finished_tx, finished_rx) = mpsc::channel();
    let monitor = std::thread::spawn(move || {
        let deadline = Instant::now() + Duration::from_secs(45);
        loop {
            let completed = database::open_database(
                &observed_data_path.join("millani-artes.sqlite3"),
            )
            .ok()
            .and_then(|connection| {
                connection
                    .query_row(
                        "SELECT COUNT(*) FROM main.receipts WHERE receivable_id = ?1 AND account_id = ?2 AND amount_cents = 1000 AND context = 'factory'",
                        rusqlite::params![RECEIVABLE_ID.as_slice(), ACCOUNT_ID.as_slice()],
                        |row| row.get::<_, i64>(0),
                    )
                    .ok()
            })
            .unwrap_or_default()
                == 1;
            if completed {
                let _ = finished_tx.send(true);
                app_handle.exit(0);
                return;
            }
            if Instant::now() >= deadline {
                let _ = finished_tx.send(false);
                app_handle.exit(1);
                return;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
    });

    let exit_code = app.run_return(|_, _| {});
    let completed = finished_rx
        .recv_timeout(Duration::from_secs(2))
        .expect("UI011_NATIVE_MONITOR_TIMEOUT");
    monitor.join().expect("UI011_NATIVE_MONITOR_PANICKED");
    assert_eq!(exit_code, 0, "UI011_NATIVE_APP_EXIT_FAILED");
    assert!(completed, "UI011_NATIVE_RECEIPT_SUBMISSION_FAILED");
    assert_eq!(counts(&data_path), (1, 1, 2));
}
