use super::{
    add_free_sale_item_for, add_product_sale_item_for, finalize_sale_for, list_sale_catalog_for,
    parse_finalize_sale, parse_free_item, parse_product_item, parse_remove_item, read_sale_for,
    remove_sale_item_for, SaleSetupState,
};
use crate::infrastructure::{account_setup, customer_setup, product_setup, AppDatabaseWriteLock};
use millani_artes::application::{
    create_account::create_account, create_customer::create_customer,
    create_product::create_product,
};
use millani_artes::database;
use millani_artes::domain::AccountType;
use std::path::PathBuf;
#[cfg(target_os = "windows")]
use std::sync::atomic::AtomicBool;
use std::sync::atomic::{AtomicU64, Ordering};
#[cfg(target_os = "windows")]
use std::sync::{mpsc, Arc};
#[cfg(target_os = "windows")]
use std::time::{Duration, Instant};

static NEXT_DIRECTORY: AtomicU64 = AtomicU64::new(1);

struct TestDirectory(PathBuf);

impl TestDirectory {
    fn new() -> Self {
        let path = std::env::temp_dir().join(format!(
            "millani-ui010-{}-{}",
            std::process::id(),
            NEXT_DIRECTORY.fetch_add(1, Ordering::Relaxed)
        ));
        assert!(!path.exists(), "UI010_TEST_DIRECTORY_ALREADY_EXISTS");
        std::fs::create_dir(&path).expect("UI010_TEST_DIRECTORY_CREATE_FAILED");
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

fn setup() -> (TestDirectory, PathBuf, SaleSetupState) {
    let directory = TestDirectory::new();
    let data_path = directory.data_path();
    let store = super::initialize_sale_store_at(&data_path).expect("UI010_DB_INIT_FAILED");
    (
        directory,
        data_path.clone(),
        SaleSetupState::new(store, data_path),
    )
}

fn body() -> tauri::ipc::InvokeBody {
    tauri::ipc::InvokeBody::Json(Default::default())
}

fn seed_product(data_path: &std::path::Path, name: &str) -> [u8; 16] {
    let mut store = product_setup::initialize_product_store_at(data_path)
        .expect("UI010_PRODUCT_STORE_INIT_FAILED");
    create_product(
        name.to_owned(),
        "Descrição privada do catálogo".to_owned(),
        1500,
        &mut account_setup::SystemUuidGenerator,
        &account_setup::SystemClock,
        &mut store,
    )
    .expect("UI010_PRODUCT_SEED_FAILED")
    .id
}

fn seed_customer(data_path: &std::path::Path) -> [u8; 16] {
    let mut store = customer_setup::initialize_customer_store_at(data_path)
        .expect("UI010_CUSTOMER_STORE_INIT_FAILED");
    create_customer(
        "Cliente de teste".to_owned(),
        Some("(11) 99999-9999".to_owned()),
        &mut account_setup::SystemUuidGenerator,
        &account_setup::SystemClock,
        &mut store,
    )
    .expect("UI010_CUSTOMER_SEED_FAILED")
    .id
}

fn seed_account(data_path: &std::path::Path) -> [u8; 16] {
    let mut store = account_setup::initialize_account_store_at(data_path)
        .expect("UI010_ACCOUNT_STORE_INIT_FAILED");
    create_account(
        "Dinheiro".to_owned(),
        AccountType::Cash,
        0,
        &mut account_setup::SystemUuidGenerator,
        &account_setup::SystemClock,
        &mut store,
    )
    .expect("UI010_ACCOUNT_SEED_FAILED")
    .id
}

fn add_product_body(product_id: [u8; 16]) -> tauri::ipc::InvokeBody {
    let mut body = body();
    let tauri::ipc::InvokeBody::Json(object) = &mut body else {
        unreachable!("UI010_JSON_BODY_EXPECTED");
    };
    object["saleId"] = Option::<Vec<u8>>::None.into();
    object["productId"] = product_id.to_vec().into();
    object["quantity"] = "2".into();
    object["unitPriceCents"] = "1000".into();
    object["discount"]["type"] = "percent".into();
    object["discount"]["basisPoints"] = "1000".into();
    body
}

fn add_free_body(sale_id: [u8; 16]) -> tauri::ipc::InvokeBody {
    let mut body = body();
    let tauri::ipc::InvokeBody::Json(object) = &mut body else {
        unreachable!("UI010_JSON_BODY_EXPECTED");
    };
    object["saleId"] = Some(sale_id.to_vec()).into();
    object["description"] = "Serviço opcional".into();
    object["quantity"] = "1".into();
    object["unitPriceCents"] = "500".into();
    object["discount"]["type"] = "amount".into();
    object["discount"]["amountCents"] = "0".into();
    body
}

fn remove_body(sale_id: [u8; 16], item_id: &[u8]) -> tauri::ipc::InvokeBody {
    let mut body = body();
    let tauri::ipc::InvokeBody::Json(object) = &mut body else {
        unreachable!("UI010_JSON_BODY_EXPECTED");
    };
    object["saleId"] = sale_id.to_vec().into();
    object["itemId"] = item_id.to_vec().into();
    body
}

fn finalize_body(
    sale_id: [u8; 16],
    account_id: [u8; 16],
    customer_id: [u8; 16],
) -> tauri::ipc::InvokeBody {
    let mut body = body();
    let tauri::ipc::InvokeBody::Json(object) = &mut body else {
        unreachable!("UI010_JSON_BODY_EXPECTED");
    };
    object["saleId"] = sale_id.to_vec().into();
    object["payments"] = Vec::<String>::new().into();
    object["payments"]
        .as_array_mut()
        .unwrap()
        .push(Default::default());
    object["payments"][0]["accountId"] = account_id.to_vec().into();
    object["payments"][0]["amountCents"] = "800".into();
    object["payments"][0]["context"] = "home".into();
    object["pending"]["customerId"] = customer_id.to_vec().into();
    object["pending"]["dueAtMs"] = "1798761599999".into();
    body
}

#[test]
fn sale_catalog_and_item_lifecycle_keep_financial_writes_in_finalization() {
    let (_directory, data_path, state) = setup();
    let write_lock = AppDatabaseWriteLock::default();
    let active_product_id = seed_product(&data_path, "Vaso ativo");
    let inactive_product_id = seed_product(&data_path, "Vaso inativo");
    let customer_id = seed_customer(&data_path);
    let account_id = seed_account(&data_path);
    let connection = database::open_database(&data_path.join("millani-artes.sqlite3"))
        .expect("UI010_DATABASE_OPEN_FAILED");
    connection
        .execute(
            "UPDATE main.products SET is_active = 0 WHERE id = ?1",
            [inactive_product_id.as_slice()],
        )
        .expect("UI010_PRODUCT_DEACTIVATE_FAILED");
    drop(connection);

    let (products, customers) =
        list_sale_catalog_for(&state, &write_lock).expect("UI010_CATALOG_READ_FAILED");
    assert_eq!(products.len(), 1);
    assert_eq!(products[0].0, active_product_id);
    assert_eq!(products[0].1, "Vaso ativo");
    assert_eq!(products[0].2, "Descrição privada do catálogo");
    assert_eq!(products[0].3, "1500");
    assert_eq!(
        customers,
        vec![(customer_id.to_vec(), "Cliente de teste".to_owned())]
    );

    let sale_id = add_product_sale_item_for(
        &state,
        &write_lock,
        parse_product_item(&add_product_body(active_product_id))
            .expect("UI010_PRODUCT_ITEM_PARSE_FAILED"),
    )
    .expect("UI010_PRODUCT_ITEM_ADD_FAILED");
    let sale_id: [u8; 16] = sale_id.try_into().expect("UI010_SALE_ID_INVALID");
    let open_sale = read_sale_for(&state, &write_lock, sale_id)
        .expect("UI010_OPEN_SALE_READ_FAILED")
        .expect("UI010_OPEN_SALE_MISSING");
    assert_eq!(open_sale.1, "open");
    assert_eq!(open_sale.2.len(), 1);
    assert_eq!(open_sale.2[0].2, "Descrição privada do catálogo");
    assert_eq!(open_sale.2[0].5, "200");
    assert_eq!(open_sale.2[0].6, "1800");

    add_free_sale_item_for(
        &state,
        &write_lock,
        parse_free_item(&add_free_body(sale_id)).expect("UI010_FREE_ITEM_PARSE_FAILED"),
    )
    .expect("UI010_FREE_ITEM_ADD_FAILED");
    let with_free_item = read_sale_for(&state, &write_lock, sale_id)
        .expect("UI010_FREE_SALE_READ_FAILED")
        .expect("UI010_FREE_SALE_MISSING");
    assert_eq!(with_free_item.2.len(), 2);
    let free_item_id = &with_free_item.2[1].0;
    remove_sale_item_for(
        &state,
        &write_lock,
        parse_remove_item(&remove_body(sale_id, free_item_id))
            .expect("UI010_REMOVE_ITEM_PARSE_FAILED"),
    )
    .expect("UI010_ITEM_REMOVE_FAILED");

    let finalized = finalize_sale_for(
        &state,
        &write_lock,
        parse_finalize_sale(&finalize_body(sale_id, account_id, customer_id))
            .expect("UI010_FINALIZE_PARSE_FAILED"),
    )
    .expect("UI010_FINALIZE_FAILED");
    assert_eq!(finalized.0, sale_id);
    assert_eq!(finalized.1, "1800");
    assert_eq!(finalized.2, "800");
    assert_eq!(finalized.3, "1000");
    assert_eq!(
        read_sale_for(&state, &write_lock, sale_id)
            .expect("UI010_FINALIZED_SALE_READ_FAILED")
            .expect("UI010_FINALIZED_SALE_MISSING")
            .1,
        "finalized"
    );
    assert_eq!(
        finalize_sale_for(
            &state,
            &write_lock,
            parse_finalize_sale(&finalize_body(sale_id, account_id, customer_id))
                .expect("UI010_RETRY_PARSE_FAILED"),
        ),
        Err("SALE_NOT_OPEN")
    );

    let connection = database::open_database(&data_path.join("millani-artes.sqlite3"))
        .expect("UI010_DATABASE_REOPEN_FAILED");
    let (receivable_cents, due_at_ms, receivable_customer_id): (i64, i64, Vec<u8>) = connection
        .query_row(
            "SELECT amount_cents, due_at_ms, customer_id FROM main.receivables",
            [],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .expect("UI010_RECEIVABLE_READ_FAILED");
    assert_eq!(receivable_cents, 1000);
    assert_eq!(due_at_ms, 1798761599999);
    assert_eq!(receivable_customer_id, customer_id.to_vec());
    let movements: i64 = connection
        .query_row("SELECT COUNT(*) FROM main.movements", [], |row| row.get(0))
        .expect("UI010_MOVEMENT_COUNT_FAILED");
    assert_eq!(movements, 1);
    let audits: i64 = connection
        .query_row("SELECT COUNT(*) FROM main.audit_event", [], |row| {
            row.get(0)
        })
        .expect("UI010_AUDIT_COUNT_FAILED");
    assert_eq!(audits, 10);
}

#[test]
fn sale_request_parsers_reject_noncanonical_money_and_unexpected_fields() {
    let mut request = add_product_body([7; 16]);
    let tauri::ipc::InvokeBody::Json(object) = &mut request else {
        unreachable!("UI010_JSON_BODY_EXPECTED");
    };
    object["unitPriceCents"] = "01".into();
    assert_eq!(parse_product_item(&request).err(), Some("SALE_INVALID"));

    let mut request = body();
    let tauri::ipc::InvokeBody::Json(object) = &mut request else {
        unreachable!("UI010_JSON_BODY_EXPECTED");
    };
    object["saleId"] = vec![7_u8; 16].into();
    object["payments"] = Vec::<String>::new().into();
    object["payments"]
        .as_array_mut()
        .unwrap()
        .push(Default::default());
    object["payments"][0]["accountId"] = vec![8_u8; 16].into();
    object["payments"][0]["amountCents"] = "1".into();
    object["payments"][0]["context"] = "other".into();
    object["payments"][0]["phone"] = "private".into();
    object["pending"] = Option::<u8>::None.into();
    assert_eq!(parse_finalize_sale(&request).err(), Some("SALE_INVALID"));
}

#[cfg(target_os = "windows")]
#[test]
#[ignore = "Requires Windows WebView2 and production assets; hidden functional test, no visual inspection"]
fn native_ui_sale_cart_finalizes_to_sqlite_through_ipc() {
    let (directory, data_path, sale_store) = setup();
    let product_id = seed_product(&data_path, "Vaso teste UI010");
    let customer_id = seed_customer(&data_path);
    let account_id = seed_account(&data_path);
    let account_store = account_setup::initialize_account_store_at(&data_path)
        .expect("UI010_ACCOUNT_STATE_INIT_FAILED");
    assert!(!directory.0.join("webview-profile").exists());

    let mut context: tauri::Context<tauri::Wry> = tauri::generate_context!();
    let mut windows = std::mem::take(&mut context.config_mut().app.windows);
    assert_eq!(windows.len(), 1, "UI010_MAIN_WINDOW_CONFIG_MISSING");
    let window_config = windows.remove(0);
    let injected = Arc::new(AtomicBool::new(false));
    let page_injected = Arc::clone(&injected);
    let profile_path = directory.0.join("webview-profile");
    let app = tauri::Builder::default()
        .any_thread()
        .manage(AppDatabaseWriteLock::default())
        .manage(account_setup::AccountSetupState::new(
            account_store,
            data_path.clone(),
        ))
        .manage(sale_store)
        .invoke_handler(tauri::generate_handler![
            super::list_sale_catalog,
            super::add_product_sale_item,
            super::add_free_sale_item,
            super::read_sale,
            super::remove_sale_item,
            super::finalize_sale,
            crate::infrastructure::entry_setup::list_accounts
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
                                    throw new Error('UI010_ELEMENT_TIMEOUT');
                                  };
                                  const setValue = (element, value) => {
                                    const setter = Object.getOwnPropertyDescriptor(
                                      Object.getPrototypeOf(element), 'value'
                                    ).set;
                                    setter.call(element, value);
                                    element.dispatchEvent(new Event(
                                      element instanceof HTMLSelectElement ? 'change' : 'input',
                                      { bubbles: true }
                                    ));
                                  };
                                  const product = await waitFor('#sale-product option[value]:not([value=""])');
                                  setValue(document.querySelector('#sale-product'), product.value);
                                  await waitFor('#sale-price', element => element.value === '15,00');
                                  document.querySelector('#sale-product').closest('form').requestSubmit();
                                  await waitFor('.sale-items li');
                                  const addPayment = Array.from(document.querySelectorAll('button'))
                                    .find(button => button.textContent.trim() === 'Adicionar pagamento');
                                  addPayment.click();
                                  const account = await waitFor('#sale-account-0 option[value]:not([value=""])');
                                  setValue(document.querySelector('#sale-account-0'), account.value);
                                  setValue(document.querySelector('#sale-payment-0'), '8,00');
                                  setValue(document.querySelector('#sale-context-0'), 'factory');
                                  const customer = await waitFor('#sale-customer option[value]:not([value=""])');
                                  setValue(document.querySelector('#sale-customer'), customer.value);
                                  setValue(document.querySelector('#sale-due-at'), '2026-12-30T10:00');
                                  document.querySelector('#sale-due-at').closest('form').requestSubmit();
                                })().catch(() => {});"#,
                            )
                            .expect("UI010_NATIVE_SCRIPT_INJECTION_FAILED");
                    }
                })
                .build()?;
            Ok(())
        })
        .build(context)
        .expect("UI010_NATIVE_TAURI_BUILD_FAILED");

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
                        "SELECT sale.status,item.product_id,item.description,item.unit_price_cents,item.total_cents,movement.amount_cents,movement.context,movement.account_id,receivable.amount_cents,receivable.due_at_ms,receivable.customer_id FROM main.sales AS sale JOIN main.sale_items AS item ON item.sale_id=sale.id JOIN main.movements AS movement ON movement.kind='entry' JOIN main.receivables AS receivable ON receivable.sale_id=sale.id WHERE sale.status='finalized'",
                        [],
                        |row| {
                            Ok(
                                row.get::<_, String>(0)? == "finalized"
                                    && row.get::<_, Vec<u8>>(1)? == product_id
                                    && row.get::<_, String>(2)? == "Descrição privada do catálogo"
                                    && row.get::<_, i64>(3)? == 1500
                                    && row.get::<_, i64>(4)? == 1500
                                    && row.get::<_, i64>(5)? == 800
                                    && row.get::<_, String>(6)? == "factory"
                                    && row.get::<_, Vec<u8>>(7)? == account_id
                                    && row.get::<_, i64>(8)? == 700
                                    && row.get::<_, i64>(9)? > 0
                                    && row.get::<_, Vec<u8>>(10)? == customer_id.to_vec(),
                            )
                        },
                    )
                    .ok()
            })
            .unwrap_or(false);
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
        .expect("UI010_NATIVE_MONITOR_TIMEOUT");
    monitor.join().expect("UI010_NATIVE_MONITOR_PANICKED");
    assert_eq!(exit_code, 0, "UI010_NATIVE_APP_EXIT_FAILED");
    assert!(completed, "UI010_NATIVE_SALE_FINALIZATION_FAILED");
}
