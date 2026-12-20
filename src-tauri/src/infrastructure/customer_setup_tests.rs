use super::{create_customer_from_request_for, initialize_customer_store_at, CustomerSetupState};
use crate::infrastructure::AppDatabaseWriteLock;
use millani_artes::database;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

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
    arguments["phone"] = match phone {
        Some(value) => value.into(),
        None => Default::default(),
    };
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
        count("accounts"),
        count("sales"),
        count("receivables"),
    )
}

#[test]
fn creates_customer_and_audit_without_financial_effects() {
    let (_directory, data_path, state) = setup();

    create_customer_from_request_for(
        &state,
        &AppDatabaseWriteLock::default(),
        &body("  Cliente Árvore 🪴  ", Some("(11) 91234-5678")),
    )
    .expect("UI009_CREATE_FAILED");

    let connection = database::open_database(&data_path.join("millani-artes.sqlite3"))
        .expect("UI009_DATABASE_REOPEN_FAILED");
    let (name, phone): (String, Option<String>) = connection
        .query_row("SELECT name, phone FROM main.customers", [], |row| {
            Ok((row.get(0)?, row.get(1)?))
        })
        .expect("UI009_CUSTOMER_READ_FAILED");
    assert_eq!(name, "  Cliente Árvore 🪴  ");
    assert_eq!(phone.as_deref(), Some("(11) 91234-5678"));

    let (operation, entity, entity_id_length): (String, String, i64) = connection
        .query_row(
            "SELECT operation, entity, length(entity_id) FROM main.audit_event",
            [],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .expect("UI009_AUDIT_READ_FAILED");
    assert_eq!(operation, "customer_create");
    assert_eq!(entity, "customer");
    assert_eq!(entity_id_length, 16);
    assert_eq!(counts(&data_path), (1, 1, 0, 0, 0));
}

#[test]
fn accepts_null_phone_without_rewriting_it() {
    let (_directory, data_path, state) = setup();
    create_customer_from_request_for(
        &state,
        &AppDatabaseWriteLock::default(),
        &body("Cliente sem telefone", None),
    )
    .expect("UI009_NULL_PHONE_CREATE_FAILED");

    let connection = database::open_database(&data_path.join("millani-artes.sqlite3"))
        .expect("UI009_DATABASE_REOPEN_FAILED");
    let phone: Option<String> = connection
        .query_row("SELECT phone FROM main.customers", [], |row| row.get(0))
        .expect("UI009_NULL_PHONE_READ_FAILED");
    assert_eq!(phone, None);
}

#[test]
fn rejects_invalid_name_or_phone_before_writing() {
    let (_directory, data_path, state) = setup();
    let write_lock = AppDatabaseWriteLock::default();

    assert_eq!(
        create_customer_from_request_for(
            &state,
            &write_lock,
            &body(" \u{00a0}\u{2007}\u{202f}\u{3000} ", None),
        ),
        Err("CUSTOMER_NAME_INVALID")
    );
    assert_eq!(
        create_customer_from_request_for(
            &state,
            &write_lock,
            &body("Cliente", Some("11912345678")),
        ),
        Err("CUSTOMER_PHONE_INVALID")
    );
    assert_eq!(counts(&data_path), (0, 0, 0, 0, 0));
}

#[test]
fn rejects_malformed_payloads_without_writing() {
    let (_directory, data_path, state) = setup();
    let write_lock = AppDatabaseWriteLock::default();

    assert_eq!(
        create_customer_from_request_for(
            &state,
            &write_lock,
            &tauri::ipc::InvokeBody::Raw(b"not-json".to_vec()),
        ),
        Err("CUSTOMER_INVALID")
    );

    let mut extra = body("Cliente", None);
    if let tauri::ipc::InvokeBody::Json(arguments) = &mut extra {
        arguments["unexpected"] = "secret".into();
    }
    assert_eq!(
        create_customer_from_request_for(&state, &write_lock, &extra),
        Err("CUSTOMER_INVALID")
    );

    let mut missing = body("Cliente", None);
    if let tauri::ipc::InvokeBody::Json(arguments) = &mut missing {
        arguments.as_object_mut().unwrap().remove("phone");
    }
    assert_eq!(
        create_customer_from_request_for(&state, &write_lock, &missing),
        Err("CUSTOMER_INVALID")
    );

    let mut missing_name = body("Cliente", None);
    if let tauri::ipc::InvokeBody::Json(arguments) = &mut missing_name {
        arguments.as_object_mut().unwrap().remove("name");
    }
    assert_eq!(
        create_customer_from_request_for(&state, &write_lock, &missing_name),
        Err("CUSTOMER_INVALID")
    );

    let mut wrong_name_type = body("Cliente", None);
    if let tauri::ipc::InvokeBody::Json(arguments) = &mut wrong_name_type {
        arguments["name"] = 123.into();
    }
    assert_eq!(
        create_customer_from_request_for(&state, &write_lock, &wrong_name_type),
        Err("CUSTOMER_INVALID")
    );

    let mut wrong_type = body("Cliente", None);
    if let tauri::ipc::InvokeBody::Json(arguments) = &mut wrong_type {
        arguments["phone"] = 123.into();
    }
    assert_eq!(
        create_customer_from_request_for(&state, &write_lock, &wrong_type),
        Err("CUSTOMER_INVALID")
    );
    assert_eq!(counts(&data_path), (0, 0, 0, 0, 0));
}

#[test]
fn audit_failure_rolls_back_recovers_store_and_allows_retry() {
    let (_directory, data_path, state) = setup();
    let database_path = data_path.join("millani-artes.sqlite3");
    let connection = database::open_database(&database_path).expect("UI009_DB_OPEN_FAILED");
    connection
        .execute_batch(
            "CREATE TRIGGER main.reject_ui009_audit
             BEFORE INSERT ON audit_event
             WHEN NEW.operation = 'customer_create'
             BEGIN SELECT RAISE(ABORT, 'synthetic UI009 persistence failure'); END;",
        )
        .expect("UI009_TRIGGER_CREATE_FAILED");
    drop(connection);

    let write_lock = AppDatabaseWriteLock::default();
    let request = body("Cliente retry", None);
    assert_eq!(
        create_customer_from_request_for(&state, &write_lock, &request),
        Err("CUSTOMER_CREATE_FAILED")
    );
    assert_eq!(counts(&data_path), (0, 0, 0, 0, 0));

    let connection = database::open_database(&database_path).expect("UI009_DB_REOPEN_FAILED");
    connection
        .execute_batch("DROP TRIGGER main.reject_ui009_audit;")
        .expect("UI009_TRIGGER_DROP_FAILED");
    drop(connection);

    create_customer_from_request_for(&state, &write_lock, &request).expect("UI009_RETRY_FAILED");
    assert_eq!(counts(&data_path), (1, 1, 0, 0, 0));
}

#[test]
fn poisoned_shared_write_lock_returns_static_error_without_writing() {
    let (_directory, data_path, state) = setup();
    let write_lock = AppDatabaseWriteLock::default();
    let panic = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        let _guard = write_lock.lock().expect("UI009_LOCK_ACQUIRE_FAILED");
        panic!("synthetic UI009 lock poisoning");
    }));
    assert!(panic.is_err());

    assert_eq!(
        create_customer_from_request_for(&state, &write_lock, &body("Cliente", None)),
        Err("CUSTOMER_CREATE_FAILED")
    );
    assert_eq!(counts(&data_path), (0, 0, 0, 0, 0));
}
