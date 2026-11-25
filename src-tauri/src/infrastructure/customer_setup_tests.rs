use super::{create_customer_from_request_for, initialize_customer_store_at, CustomerSetupState};
use crate::infrastructure::AppDatabaseWriteLock;
use millani_artes::database;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc, Arc};
use std::time::{Duration, Instant};

static NEXT_DIRECTORY: AtomicU64 = AtomicU64::new(1);

struct TestDirectory(PathBuf);

impl TestDirectory {
    fn new() -> Self {
        let path = std::env::temp_dir().join(format!(
            "millani-ui009-{}-{}",
            std::process::id(),
            NEXT_DIRECTORY.fetch_add(1, Ordering::Relaxed)
        ));
        assert!(!path.exists(), "UI009_TEST_DIRECTORY_ALREADY_EXISTS");
        std::fs::create_dir(&path).expect("UI009_TEST_DIRECTORY_CREATE_FAILED");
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

fn setup() -> (TestDirectory, PathBuf, CustomerSetupState) {
    let directory = TestDirectory::new();
    let data_path = directory.data_path();
    let store = initialize_customer_store_at(&data_path).expect("UI009_DB_INIT_FAILED");
    let state = CustomerSetupState::new(store, data_path.clone());
    (directory, data_path, state)
}

fn body(name: &str, phone: Option<&str>) -> tauri::ipc::InvokeBody {
    let mut body = tauri::ipc::InvokeBody::Json(Default::default());
    let tauri::ipc::InvokeBody::Json(arguments) = &mut body else {
        unreachable!("UI009_JSON_BODY_EXPECTED");
    };
    arguments["name"] = name.into();
    arguments["phone"] = phone.map_or_else(Default::default, |value| value.into());
    body
}

fn counts(path: &Path) -> (i64, i64, i64, i64, i64) {
    let connection = database::open_database(&path.join("millani-artes.sqlite3"))
        .expect("UI009_DATABASE_REOPEN_FAILED");
    let count = |table: &str| {
        connection
            .query_row(&format!("SELECT COUNT(*) FROM main.{table}"), [], |row| {
                row.get(0)
            })
            .expect("UI009_TABLE_COUNT_FAILED")
    };
    (
        count("customers"),
        count("audit_event"),
        count("movements"),
        count("sales"),
        count("receivables"),
    )
}

#[test]
fn creates_customers_with_optional_phone_and_audit_only() {
    let (_directory, data_path, state) = setup();
    let write_lock = AppDatabaseWriteLock::default();

    create_customer_from_request_for(&state, &write_lock, &body("  Ana  ", None))
        .expect("UI009_CREATE_WITHOUT_PHONE_FAILED");
    create_customer_from_request_for(&state, &write_lock, &body("Mila", Some("(11) 91234-5678")))
        .expect("UI009_CREATE_WITH_PHONE_FAILED");

    let connection = database::open_database(&data_path.join("millani-artes.sqlite3"))
        .expect("UI009_DATABASE_REOPEN_FAILED");
    let mut statement = connection
        .prepare("SELECT name, phone FROM main.customers ORDER BY name")
        .expect("UI009_CUSTOMER_QUERY_PREPARE_FAILED");
    let rows = statement
        .query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, Option<String>>(1)?))
        })
        .expect("UI009_CUSTOMER_QUERY_FAILED")
        .collect::<Result<Vec<_>, _>>()
        .expect("UI009_CUSTOMER_ROWS_FAILED");
    assert_eq!(
        rows,
        vec![
            ("  Ana  ".to_owned(), None),
            ("Mila".to_owned(), Some("(11) 91234-5678".to_owned()))
        ]
    );
    assert_eq!(counts(&data_path), (2, 2, 0, 0, 0));
}

#[test]
fn rejects_invalid_payload_and_domain_values_without_writes() {
    let (_directory, data_path, state) = setup();
    let write_lock = AppDatabaseWriteLock::default();

    let mut extra = body("Ana", None);
    let tauri::ipc::InvokeBody::Json(arguments) = &mut extra else {
        unreachable!("UI009_JSON_BODY_EXPECTED");
    };
    arguments["private"] = "not accepted".into();
    assert_eq!(
        create_customer_from_request_for(&state, &write_lock, &extra),
        Err("CUSTOMER_INVALID")
    );

    let mut wrong_phone_type = body("Ana", None);
    let tauri::ipc::InvokeBody::Json(arguments) = &mut wrong_phone_type else {
        unreachable!("UI009_JSON_BODY_EXPECTED");
    };
    arguments["phone"] = true.into();
    assert_eq!(
        create_customer_from_request_for(&state, &write_lock, &wrong_phone_type),
        Err("CUSTOMER_INVALID")
    );
    assert_eq!(
        create_customer_from_request_for(&state, &write_lock, &body("  \t", None)),
        Err("CUSTOMER_NAME_INVALID")
    );
    assert_eq!(
        create_customer_from_request_for(&state, &write_lock, &body("Ana", Some("11 99999-9999"))),
        Err("CUSTOMER_PHONE_INVALID")
    );
    assert_eq!(counts(&data_path), (0, 0, 0, 0, 0));
}

#[test]
fn poisoned_write_lock_fails_without_writing() {
    let (_directory, data_path, state) = setup();
    let write_lock = Arc::new(AppDatabaseWriteLock::default());
    let poison_lock = Arc::clone(&write_lock);
    let _ = std::thread::spawn(move || {
        let _guard = poison_lock.lock().expect("UI009_LOCK_FAILED");
        panic!("UI009_SYNTHETIC_LOCK_POISON");
    })
    .join();

    assert_eq!(
        create_customer_from_request_for(&state, &write_lock, &body("Ana", None)),
        Err("CUSTOMER_CREATE_FAILED")
    );
    assert_eq!(counts(&data_path), (0, 0, 0, 0, 0));
}

#[test]
fn recovers_after_audit_failure_and_allows_retry() {
    let (_directory, data_path, state) = setup();
    let write_lock = AppDatabaseWriteLock::default();
    let connection = database::open_database(&data_path.join("millani-artes.sqlite3"))
        .expect("UI009_DATABASE_OPEN_FAILED");
    connection
        .execute_batch(
            "CREATE TRIGGER reject_customer_audit BEFORE INSERT ON main.audit_event
             WHEN NEW.operation = 'customer_create'
             BEGIN SELECT RAISE(ABORT, 'synthetic'); END;",
        )
        .expect("UI009_TRIGGER_CREATE_FAILED");

    assert_eq!(
        create_customer_from_request_for(&state, &write_lock, &body("Ana", None)),
        Err("CUSTOMER_CREATE_FAILED")
    );
    assert_eq!(counts(&data_path), (0, 0, 0, 0, 0));
    let connection = database::open_database(&data_path.join("millani-artes.sqlite3"))
        .expect("UI009_DATABASE_REOPEN_FAILED");
    connection
        .execute_batch("DROP TRIGGER main.reject_customer_audit;")
        .expect("UI009_TRIGGER_DROP_FAILED");

    create_customer_from_request_for(&state, &write_lock, &body("Ana", None))
        .expect("UI009_RETRY_FAILED");
    assert_eq!(counts(&data_path), (1, 1, 0, 0, 0));
}

#[cfg(target_os = "windows")]
#[test]
#[ignore = "Requires Windows WebView2 and production assets; hidden functional test, no visual inspection"]
fn native_ui_submit_creates_customer_through_ipc_and_sqlite() {
    let (directory, data_path, state) = setup();
    let profile_path = directory.0.join("webview-profile");
    assert!(
        !profile_path.exists(),
        "UI009_WEBVIEW_PROFILE_ALREADY_EXISTS"
    );

    let mut context: tauri::Context<tauri::Wry> = tauri::generate_context!();
    let mut windows = std::mem::take(&mut context.config_mut().app.windows);
    assert_eq!(windows.len(), 1, "UI009_MAIN_WINDOW_CONFIG_MISSING");
    let window_config = windows.remove(0);
    let inject_once = Arc::new(AtomicBool::new(false));
    let page_inject_once = Arc::clone(&inject_once);

    let app = tauri::Builder::default()
        .any_thread()
        .manage(state)
        .manage(AppDatabaseWriteLock::default())
        .invoke_handler(tauri::generate_handler![super::create_customer])
        .setup(move |app| {
            tauri::WebviewWindowBuilder::from_config(app, &window_config)?
                .visible(false)
                .skip_taskbar(true)
                .data_directory(profile_path)
                .on_page_load(move |webview, payload| {
                    if payload.event() == tauri::webview::PageLoadEvent::Finished
                        && !page_inject_once.swap(true, Ordering::SeqCst)
                    {
                        webview
                            .eval(
                                r#"(async () => {
                                  const deadline = Date.now() + 10000;
                                  let name = document.querySelector('#customer-name');
                                  while (!name && Date.now() < deadline) {
                                    await new Promise(resolve => setTimeout(resolve, 25));
                                    name = document.querySelector('#customer-name');
                                  }
                                  const phone = document.querySelector('#customer-phone');
                                  if (!name || !phone) return;
                                  const setValue = (element, value) => {
                                    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(element, value);
                                    element.dispatchEvent(new Event('input', { bubbles: true }));
                                  };
                                  setValue(name, 'UI009 native synthetic');
                                  setValue(phone, '(11) 91234-5678');
                                  await new Promise(resolve => setTimeout(resolve, 50));
                                  name.form.requestSubmit();
                                })();"#,
                            )
                            .expect("UI009_NATIVE_FORM_INJECTION_FAILED");
                    }
                })
                .build()?;
            Ok(())
        })
        .build(context)
        .expect("UI009_NATIVE_TAURI_BUILD_FAILED");

    let app_handle = app.handle().clone();
    let observed_data_path = data_path.clone();
    let (finished_tx, finished_rx) = mpsc::channel();
    let monitor = std::thread::spawn(move || {
        let deadline = Instant::now() + Duration::from_secs(30);
        loop {
            let customer_exists =
                database::open_database(&observed_data_path.join("millani-artes.sqlite3"))
                    .ok()
                    .and_then(|connection| {
                        connection
                    .query_row(
                        "SELECT COUNT(*) FROM main.customers WHERE name = ?1 AND phone = ?2",
                        rusqlite::params!["UI009 native synthetic", "(11) 91234-5678"],
                        |row| row.get::<_, i64>(0),
                    )
                    .ok()
                    })
                    .unwrap_or_default()
                    == 1;
            if customer_exists {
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
    let created = finished_rx
        .recv_timeout(Duration::from_secs(2))
        .expect("UI009_NATIVE_MONITOR_TIMEOUT");
    monitor.join().expect("UI009_NATIVE_MONITOR_PANICKED");
    assert_eq!(exit_code, 0, "UI009_NATIVE_APP_EXIT_FAILED");
    assert!(created, "UI009_NATIVE_CUSTOMER_SUBMISSION_FAILED");
    assert_eq!(counts(&data_path), (1, 1, 0, 0, 0));
}
