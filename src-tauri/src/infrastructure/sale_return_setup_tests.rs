use super::sale_return_setup::{
    cancel_paid_sale_for, list_returnable_sales_for, record_sale_refund_for,
    record_sale_return_for, SaleReturnSetupState,
};
use crate::infrastructure::{account_setup, AppDatabaseWriteLock};
use millani_artes::database::open_database;
use rusqlite::params;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
#[cfg(target_os = "windows")]
use std::sync::{atomic::AtomicBool, mpsc, Arc, Mutex};
#[cfg(target_os = "windows")]
use std::time::{Duration, Instant};
use std::time::{SystemTime, UNIX_EPOCH};
#[cfg(target_os = "windows")]
use tauri::{Listener, Manager};

const ACCOUNT_ID: [u8; 16] = [1; 16];
const SALE_ID: [u8; 16] = [2; 16];
const ITEM_ID: [u8; 16] = [3; 16];
static NEXT_DIRECTORY: AtomicU64 = AtomicU64::new(1);

struct TestDirectory(PathBuf);

impl TestDirectory {
    fn new() -> Self {
        // A recycled test PID must not reuse a directory left by an interrupted run.
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("UI013_SYSTEM_TIME_INVALID")
            .as_nanos();
        let path = std::env::temp_dir().join(format!(
            "millani-ui013-{}-{nonce}-{}",
            std::process::id(),
            NEXT_DIRECTORY.fetch_add(1, Ordering::Relaxed)
        ));
        std::fs::create_dir(&path).expect("UI013_TEMP_DIRECTORY_CREATE_FAILED");
        Self(path)
    }

    fn data_path(&self) -> PathBuf {
        self.0.join("data")
    }
}

impl Drop for TestDirectory {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn setup() -> (
    TestDirectory,
    PathBuf,
    SaleReturnSetupState,
    AppDatabaseWriteLock,
) {
    let directory = TestDirectory::new();
    let data_path = directory.data_path();
    let connection =
        account_setup::initialize_database_at(&data_path).expect("UI013_DATABASE_INIT_FAILED");
    connection
        .execute(
            "INSERT INTO main.accounts(id,name,account_type,initial_balance_cents) VALUES(?1,'Conta de teste','cash',0)",
            [ACCOUNT_ID.as_slice()],
        )
        .expect("UI013_ACCOUNT_SEED_FAILED");
    connection
        .execute(
            "INSERT INTO main.sales(id,status) VALUES(?1,'finalized')",
            [SALE_ID.as_slice()],
        )
        .expect("UI013_SALE_SEED_FAILED");
    connection
        .execute(
            "INSERT INTO main.sale_items(id,sale_id,position,product_id,description,quantity,unit_price_cents,discount_cents,total_cents) VALUES(?1,?2,0,NULL,'Item sintético',2,500,0,1000)",
            params![ITEM_ID.as_slice(), SALE_ID.as_slice()],
        )
        .expect("UI013_ITEM_SEED_FAILED");
    connection
        .execute(
            "INSERT INTO main.movements(id,kind,amount_cents,context,account_id) VALUES(?1,'entry',1000,'home',?2)",
            params![[4_u8; 16].as_slice(), ACCOUNT_ID.as_slice()],
        )
        .expect("UI013_PAYMENT_SEED_FAILED");
    drop(connection);
    (
        directory,
        data_path.clone(),
        SaleReturnSetupState::new(data_path),
        AppDatabaseWriteLock::default(),
    )
}

fn return_body() -> tauri::ipc::InvokeBody {
    let mut body = tauri::ipc::InvokeBody::Json(Default::default());
    let tauri::ipc::InvokeBody::Json(fields) = &mut body else {
        unreachable!("UI013_JSON_BODY_EXPECTED");
    };
    fields["saleItemId"] = ITEM_ID.to_vec().into();
    fields["quantity"] = "1".into();
    body
}

fn cancellation_body(amount_cents: &str) -> tauri::ipc::InvokeBody {
    let mut body = tauri::ipc::InvokeBody::Json(Default::default());
    let tauri::ipc::InvokeBody::Json(fields) = &mut body else {
        unreachable!("UI013_JSON_BODY_EXPECTED");
    };
    fields["preview"] = Vec::<u8>::new().into();
    let preview = fields["preview"].as_array_mut().unwrap();
    preview.push(SALE_ID.to_vec().into());
    preview.push(Vec::<u8>::new().into());
    preview.push(Vec::<u8>::new().into());

    let returns = fields["preview"][1].as_array_mut().unwrap();
    returns.push(Vec::<u8>::new().into());
    let return_row = returns[0].as_array_mut().unwrap();
    return_row.push(ITEM_ID.to_vec().into());
    return_row.push("2".into());
    return_row.push(amount_cents.into());

    let refunds = fields["preview"][2].as_array_mut().unwrap();
    refunds.push(Vec::<u8>::new().into());
    let refund_row = refunds[0].as_array_mut().unwrap();
    refund_row.push(1_u8.into());
    refund_row.push(ITEM_ID.to_vec().into());
    refund_row.push(amount_cents.into());

    fields["routes"] = Vec::<u8>::new().into();
    let routes = fields["routes"].as_array_mut().unwrap();
    routes.push(Vec::<u8>::new().into());
    let route = routes[0].as_array_mut().unwrap();
    route.push(1_u8.into());
    route.push(ITEM_ID.to_vec().into());
    route.push(ACCOUNT_ID.to_vec().into());
    route.push("factory".into());
    body
}

#[test]
fn malformed_return_is_rejected_before_database_access() {
    let directory = TestDirectory::new();
    let state = SaleReturnSetupState::new(directory.data_path());
    let result = record_sale_return_for(
        &state,
        &AppDatabaseWriteLock::default(),
        &tauri::ipc::InvokeBody::Json(Default::default()),
    );

    assert_eq!(result, Err("SALE_RETURN_INVALID"));
    assert!(!directory.data_path().exists());
}

#[test]
fn return_and_refund_keep_partial_refund_amount_and_account_explicit() {
    let (_directory, data_path, state, write_lock) = setup();
    let before = list_returnable_sales_for(&state, &write_lock).expect("UI013_INITIAL_LIST_FAILED");
    assert_eq!(before.len(), 1);
    assert_eq!(before[0].2[0].2, "2");
    assert_eq!(before[0].2[0].3, "2");
    assert!(before[0].3.is_empty());

    record_sale_return_for(&state, &write_lock, &return_body()).expect("UI013_RETURN_FAILED");
    let after_return =
        list_returnable_sales_for(&state, &write_lock).expect("UI013_RETURN_LIST_FAILED");
    assert_eq!(after_return[0].2[0].3, "1");
    assert_eq!(after_return[0].3[0].4, "500");
    let return_item_id = after_return[0].3[0].0.clone();

    record_sale_refund_for(&state, &write_lock, &{
        let mut body = tauri::ipc::InvokeBody::Json(Default::default());
        let tauri::ipc::InvokeBody::Json(fields) = &mut body else {
            unreachable!("UI013_JSON_BODY_EXPECTED");
        };
        fields["returnItemId"] = return_item_id.into();
        fields["amountCents"] = "300".into();
        fields["accountId"] = ACCOUNT_ID.to_vec().into();
        fields["context"] = "factory".into();
        body
    })
    .expect("UI013_REFUND_FAILED");

    let connection = open_database(&data_path.join("millani-artes.sqlite3"))
        .expect("UI013_DATABASE_REOPEN_FAILED");
    let (amount, context, account_id) = connection
        .query_row(
            "SELECT amount_cents,context,account_id FROM main.movements WHERE kind='exit'",
            [],
            |row| {
                Ok((
                    row.get::<_, i64>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, Vec<u8>>(2)?,
                ))
            },
        )
        .expect("UI013_REFUND_MOVEMENT_MISSING");
    assert_eq!(amount, 300);
    assert_eq!(context, "factory");
    assert_eq!(account_id, ACCOUNT_ID);

    let after_refund =
        list_returnable_sales_for(&state, &write_lock).expect("UI013_REFUND_LIST_FAILED");
    assert_eq!(after_refund[0].3[0].4, "200");
}

#[test]
fn stale_cancellation_preview_writes_nothing_then_explicit_route_cancels_atomically() {
    let (_directory, data_path, state, write_lock) = setup();
    assert_eq!(
        cancel_paid_sale_for(&state, &write_lock, &cancellation_body("999")),
        Err("SALE_CANCEL_INVALID")
    );
    let connection = open_database(&data_path.join("millani-artes.sqlite3"))
        .expect("UI013_STALE_DATABASE_REOPEN_FAILED");
    let stale_counts = connection
        .query_row(
            "SELECT (SELECT COUNT(*) FROM main.sale_cancellations),(SELECT COUNT(*) FROM main.sale_return_items),(SELECT COUNT(*) FROM main.movements WHERE kind='exit')",
            [],
            |row| Ok((row.get::<_, i64>(0)?, row.get::<_, i64>(1)?, row.get::<_, i64>(2)?)),
        )
        .expect("UI013_STALE_COUNTS_READ_FAILED");
    assert_eq!(stale_counts, (0, 0, 0));
    drop(connection);

    cancel_paid_sale_for(&state, &write_lock, &cancellation_body("1000"))
        .expect("UI013_CANCELLATION_FAILED");
    let connection = open_database(&data_path.join("millani-artes.sqlite3"))
        .expect("UI013_CANCELLED_DATABASE_REOPEN_FAILED");
    let (cancellations, returned, refunded, context, account_id) = connection
        .query_row(
            "SELECT (SELECT COUNT(*) FROM main.sale_cancellations),(SELECT COUNT(*) FROM main.sale_return_items),(SELECT amount_cents FROM main.movements WHERE kind='exit'),(SELECT context FROM main.movements WHERE kind='exit'),(SELECT account_id FROM main.movements WHERE kind='exit')",
            [],
            |row| Ok((row.get::<_, i64>(0)?,row.get::<_, i64>(1)?,row.get::<_, i64>(2)?,row.get::<_, String>(3)?,row.get::<_, Vec<u8>>(4)?)),
        )
        .expect("UI013_CANCELLATION_RESULTS_MISSING");
    assert_eq!(cancellations, 1);
    assert_eq!(returned, 1);
    assert_eq!(refunded, 1000);
    assert_eq!(context, "factory");
    assert_eq!(account_id, ACCOUNT_ID);
    assert!(list_returnable_sales_for(&state, &write_lock)
        .expect("UI013_CANCELLED_LIST_FAILED")
        .is_empty());
}

#[cfg(target_os = "windows")]
#[test]
#[ignore = "Requires Windows WebView2 and built frontend; hidden functional test, no visual inspection"]
fn native_ui_returns_refunds_and_cancels_through_ipc_and_sqlite() {
    let (directory, data_path, sale_state, write_lock) = setup();
    let account_store = account_setup::initialize_account_store_at(&data_path)
        .expect("UI013_ACCOUNT_STATE_INIT_FAILED");
    let mut context: tauri::Context<tauri::Wry> = tauri::generate_context!();
    let mut windows = std::mem::take(&mut context.config_mut().app.windows);
    assert_eq!(windows.len(), 1, "UI013_MAIN_WINDOW_CONFIG_MISSING");
    let window_config = windows.remove(0);
    let injected = Arc::new(AtomicBool::new(false));
    let page_injected = Arc::clone(&injected);
    let script_status = Arc::new(Mutex::new(String::new()));
    let setup_script_status = Arc::clone(&script_status);
    let profile_path = directory.0.join("webview-profile");
    let app = tauri::Builder::default()
        .any_thread()
        .manage(write_lock)
        .manage(account_setup::AccountSetupState::new(
            account_store,
            data_path.clone(),
        ))
        .manage(sale_state)
        .invoke_handler(tauri::generate_handler![
            crate::infrastructure::entry_setup::list_accounts,
            crate::infrastructure::sale_return_setup::list_returnable_sales,
            crate::infrastructure::sale_return_setup::record_sale_return,
            crate::infrastructure::sale_return_setup::record_sale_refund,
            crate::infrastructure::sale_return_setup::preview_sale_cancellation,
            crate::infrastructure::sale_return_setup::cancel_paid_sale
        ])
        .setup(move |app| {
            app.add_capability(
                tauri::ipc::CapabilityBuilder::new("ui013-hidden-test")
                    .local(true)
                    .webview("main")
                    .permission("core:event:allow-emit"),
            )?;
            let script_status = setup_script_status;
            app.listen("ui013-hidden-test-status", move |event| {
                *script_status
                    .lock()
                    .expect("UI013_SCRIPT_STATUS_LOCK_FAILED") = event.payload().to_owned();
            });
            tauri::WebviewWindowBuilder::from_config(app, &window_config)?
                .visible(false)
                .skip_taskbar(true)
                .data_directory(profile_path)
                .on_page_load(move |webview, payload| {
                    if payload.event() == tauri::webview::PageLoadEvent::Finished
                        && matches!(
                            payload.url().host_str(),
                            Some("127.0.0.1" | "tauri.localhost")
                        )
                        && !page_injected.swap(true, Ordering::SeqCst)
                    {
                        webview
                            .eval(
                                r#"(async () => {
                                  let step = 'started';
                                  const report = (payload) => {
                                    step = payload;
                                    return window.__TAURI_INTERNALS__.invoke(
                                      'plugin:event|emit', { event: 'ui013-hidden-test-status', payload }
                                    );
                                  };
                                  await report('started');
                                  const deadline = Date.now() + 45000;
                                  const waitFor = async (find) => {
                                    while (Date.now() < deadline) {
                                      const value = find();
                                      if (value) return value;
                                      await new Promise(resolve => setTimeout(resolve, 25));
                                    }
                                    throw new Error('UI013_ELEMENT_TIMEOUT');
                                  };
                                  const section = await waitFor(() => [...document.querySelectorAll('section.setup-section')]
                                    .find(node => node.querySelector('h2')?.textContent.trim() === 'Devoluções e reembolsos'));
                                  await report('section');
                                  const setValue = (element, value) => {
                                    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value').set;
                                    setter.call(element, value);
                                    element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
                                  };
                                  const quantity = await waitFor(() => section.querySelector('input[type="number"]'));
                                  await report('quantity-input');
                                  setValue(quantity, '1');
                                  quantity.closest('form').requestSubmit();
                                  await report('return-submitted');

                                  const amount = await waitFor(() => section.querySelector('input[inputmode="decimal"]'));
                                  await report('return-saved');
                                  const refundForm = amount.closest('form');
                                  setValue(amount, '3,00');
                                  const refundSelects = refundForm.querySelectorAll('select');
                                  const accountOption = await waitFor(() => refundSelects[0]?.querySelector('option[value]:not([value=""])'));
                                  setValue(refundSelects[0], accountOption.value);
                                  setValue(refundSelects[1], 'factory');
                                  const refundButton = refundForm.querySelector('button[type="submit"]');
                                  await waitFor(() => refundButton && !refundButton.disabled);
                                  refundButton.click();
                                  await report('refund-submitted');

                                  const success = await waitFor(() => [...section.querySelectorAll('.form-status.success')]
                                    .find(status => status.textContent.includes('Reembolso de Item sintético registrado.')));
                                  if (!success) throw new Error('REFUND_SUCCESS_NOTICE_MISSING');
                                  await report('refund-saved');

                                  const previewButton = await waitFor(() => [...section.querySelectorAll('button')]
                                    .find(button => button.textContent.trim() === 'Pré-visualizar cancelamento integral' && !button.disabled));
                                  previewButton.click();
                                  await report('preview-requested');

                                  const preview = await waitFor(() => section.querySelector('.return-cancellation-preview'));
                                  const selects = preview.querySelectorAll('select');
                                  if (selects.length !== 3) throw new Error('CANCELLATION_ROUTES_MISSING');
                                  const cancellationAccount = await waitFor(() => selects[0].querySelector('option[value]:not([value=""])'));
                                  setValue(selects[0], cancellationAccount.value);
                                  for (const context of [...selects].slice(1)) setValue(context, 'factory');
                                  const confirmButton = [...preview.querySelectorAll('button')]
                                    .find(button => button.textContent.trim() === 'Confirmar cancelamento integral');
                                  await waitFor(() => confirmButton && !confirmButton.disabled);
                                  confirmButton.click();
                                  await report('cancel-submitted');

                                  const cancellation = await waitFor(() => [...section.querySelectorAll('.form-status.success')]
                                    .find(status => status.textContent.includes('Cancelamento integral registrado.')));
                                  if (!cancellation) throw new Error('CANCELLATION_SUCCESS_NOTICE_MISSING');
                                  await report('cancel-saved');
                                })().catch(async error => {
                                  await report('error:' + step + ':' + String(error?.message ?? error).slice(0, 120));
                                });"#,
                            )
                            .expect("UI013_NATIVE_SCRIPT_INJECTION_FAILED");
                    }
                })
                .build()?;
            Ok(())
        })
        .build(context)
        .expect("UI013_NATIVE_TAURI_BUILD_FAILED");

    let app_handle = app.handle().clone();
    let monitor_script_status = Arc::clone(&script_status);
    let observed_data_path = data_path.clone();
    let (finished_tx, finished_rx) = mpsc::channel();
    let monitor = std::thread::spawn(move || {
        let deadline = Instant::now() + Duration::from_secs(60);
        loop {
            let status = monitor_script_status
                .lock()
                .expect("UI013_SCRIPT_STATUS_LOCK_FAILED")
                .clone()
                .trim_matches('"')
                .to_owned();
            if status.starts_with("error:") {
                let _ = finished_tx.send(false);
                app_handle.exit(1);
                return;
            }
            let state = open_database(&observed_data_path.join("millani-artes.sqlite3"))
                .ok()
                .and_then(|connection| {
                    connection
                        .query_row(
                            "SELECT (SELECT COUNT(*) FROM main.sale_cancellations),(SELECT COUNT(*) FROM main.sale_return_items),(SELECT COALESCE(SUM(quantity),0) FROM main.sale_return_items),(SELECT COALESCE(SUM(movement.amount_cents),0) FROM main.sale_return_refunds AS refund JOIN main.movements AS movement ON movement.id=refund.movement_id),(SELECT COUNT(*) FROM main.movements WHERE kind='exit')",
                            [],
                            |row| Ok((row.get::<_, i64>(0)?,row.get::<_, i64>(1)?,row.get::<_, i64>(2)?,row.get::<_, i64>(3)?,row.get::<_, i64>(4)?)),
                        )
                        .ok()
                });
            let completed = status == "cancel-saved" && state == Some((1, 2, 2, 1000, 3));
            if completed {
                let _ = finished_tx.send(true);
                app_handle.exit(0);
                return;
            }
            if Instant::now() >= deadline {
                eprintln!("UI013_NATIVE_FINAL_STATE={state:?}; script={status}");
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
        .expect("UI013_NATIVE_MONITOR_TIMEOUT");
    monitor.join().expect("UI013_NATIVE_MONITOR_PANICKED");
    let last_script_status = script_status
        .lock()
        .expect("UI013_SCRIPT_STATUS_LOCK_FAILED")
        .clone();
    assert_eq!(
        exit_code, 0,
        "UI013_NATIVE_APP_EXIT_FAILED; script={last_script_status}"
    );
    assert!(
        completed,
        "UI013_NATIVE_SALE_FLOW_FAILED; script={last_script_status}"
    );
}
