use crate::infrastructure::account_setup::initialize_database_at;
use crate::infrastructure::transfer_setup::{
    create_transfer_from_request_for, initialize_transfer_store_at, TransferSetupState,
};
use crate::infrastructure::AppDatabaseWriteLock;
use millani_artes::database;
use rusqlite::params;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

struct TestDirectory(PathBuf);

impl TestDirectory {
    fn new() -> Self {
        static NEXT: AtomicU64 = AtomicU64::new(1);
        let path = std::env::temp_dir().join(format!(
            "millani-ui007-transfer-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir(&path).expect("UI007_TEMP_CREATE_FAILED");
        Self(path)
    }

    fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for TestDirectory {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

const SOURCE_ID: [u8; 16] = [0xA7; 16];
const DESTINATION_ID: [u8; 16] = [0xB8; 16];

fn setup() -> (TestDirectory, TransferSetupState) {
    let directory = TestDirectory::new();
    let connection = initialize_database_at(directory.path()).expect("UI007_DB_INIT_FAILED");
    for (id, name) in [
        (SOURCE_ID, "Conta de origem sintética"),
        (DESTINATION_ID, "Conta de destino sintética"),
    ] {
        connection
            .execute(
                "INSERT INTO main.accounts(id, name, account_type, initial_balance_cents) VALUES(?1, ?2, ?3, ?4)",
                params![id.as_slice(), name, "cash", 0_i64],
            )
            .expect("UI007_ACCOUNT_SEED_FAILED");
    }
    drop(connection);
    let store = initialize_transfer_store_at(directory.path()).expect("UI007_STORE_INIT_FAILED");
    let state = TransferSetupState::new(store, directory.path().to_path_buf());
    (directory, state)
}

fn request_body(
    source_id: &[u8],
    destination_id: &[u8],
    amount_cents: &str,
    context: &str,
) -> tauri::ipc::InvokeBody {
    let mut body = tauri::ipc::InvokeBody::Json(Default::default());
    let tauri::ipc::InvokeBody::Json(arguments) = &mut body else {
        unreachable!("UI007_JSON_BODY_EXPECTED");
    };
    arguments["sourceAccountId"] = source_id
        .iter()
        .map(|byte| u64::from(*byte))
        .collect::<Vec<_>>()
        .into();
    arguments["destinationAccountId"] = destination_id
        .iter()
        .map(|byte| u64::from(*byte))
        .collect::<Vec<_>>()
        .into();
    arguments["amountCents"] = amount_cents.into();
    arguments["context"] = context.into();
    body
}

fn counts(path: &Path) -> (i64, i64) {
    let connection = database::open_database(&path.join("millani-artes.sqlite3"))
        .expect("UI007_DB_REOPEN_FAILED");
    let movements = connection
        .query_row(
            "SELECT COUNT(*) FROM main.movements WHERE kind='transfer'",
            [],
            |row| row.get(0),
        )
        .expect("UI007_TRANSFER_COUNT_FAILED");
    let audits = connection
        .query_row(
            "SELECT COUNT(*) FROM main.audit_event WHERE entity='movement' AND operation='movement_transfer_create'",
            [],
            |row| row.get(0),
        )
        .expect("UI007_AUDIT_COUNT_FAILED");
    (movements, audits)
}

#[test]
fn valid_request_uses_fin021_and_persists_exact_transfer_and_audit() {
    let (directory, state) = setup();
    let body = request_body(&SOURCE_ID, &DESTINATION_ID, "1234", "factory");

    create_transfer_from_request_for(&state, &AppDatabaseWriteLock::default(), &body)
        .expect("UI007_TRANSFER_CREATE_FAILED");

    let connection = database::open_database(&directory.path().join("millani-artes.sqlite3"))
        .expect("UI007_DB_REOPEN_FAILED");
    let row: (String, i64, String, Option<Vec<u8>>, Vec<u8>, Vec<u8>, Option<Vec<u8>>) = connection
        .query_row(
            "SELECT kind, amount_cents, context, account_id, source_account_id, destination_account_id, category_id FROM main.movements WHERE kind='transfer'",
            [],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?, row.get(4)?, row.get(5)?, row.get(6)?)),
        )
        .expect("UI007_TRANSFER_ROW_MISSING");
    assert_eq!(
        row,
        (
            "transfer".to_string(),
            1234,
            "factory".to_string(),
            None,
            SOURCE_ID.to_vec(),
            DESTINATION_ID.to_vec(),
            None
        )
    );
    let audit: (String, String, Vec<u8>) = connection
        .query_row(
            "SELECT operation, entity, entity_id FROM main.audit_event WHERE entity='movement' AND operation='movement_transfer_create'",
            [],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .expect("UI007_AUDIT_ROW_MISSING");
    assert_eq!(audit.0, "movement_transfer_create");
    assert_eq!(audit.1, "movement");
    assert_eq!(audit.2.len(), 16);
    assert_eq!(counts(directory.path()), (1, 1));
}

#[test]
fn malformed_request_is_static_and_has_no_effect() {
    let (directory, state) = setup();
    let write_lock = AppDatabaseWriteLock::default();
    let mut body = request_body(&SOURCE_ID, &DESTINATION_ID, "1234", "home");
    let tauri::ipc::InvokeBody::Json(arguments) = &mut body else {
        unreachable!("UI007_JSON_BODY_EXPECTED");
    };
    arguments["sourceAccountId"] = "SENSITIVE_ACCOUNT_ID".into();

    let failure = create_transfer_from_request_for(&state, &write_lock, &body)
        .expect_err("UI007_BAD_ID_MUST_FAIL");
    assert_eq!(failure, "TRANSFER_INVALID");
    assert!(!failure.contains("SENSITIVE_ACCOUNT_ID"));

    let mut body = request_body(&SOURCE_ID, &DESTINATION_ID, "1234", "home");
    let tauri::ipc::InvokeBody::Json(arguments) = &mut body else {
        unreachable!("UI007_JSON_BODY_EXPECTED");
    };
    arguments["unexpected"] = "extra".into();
    assert_eq!(
        create_transfer_from_request_for(&state, &write_lock, &body),
        Err("TRANSFER_INVALID")
    );
    assert_eq!(counts(directory.path()), (0, 0));
}

#[test]
fn fin021_rejects_zero_and_same_account_without_writes() {
    let (directory, state) = setup();
    let write_lock = AppDatabaseWriteLock::default();
    let zero = request_body(&SOURCE_ID, &DESTINATION_ID, "0", "home");
    assert_eq!(
        create_transfer_from_request_for(&state, &write_lock, &zero),
        Err("TRANSFER_INVALID")
    );
    let same_account = request_body(&SOURCE_ID, &SOURCE_ID, "100", "home");
    assert_eq!(
        create_transfer_from_request_for(&state, &write_lock, &same_account),
        Err("TRANSFER_INVALID")
    );
    assert_eq!(counts(directory.path()), (0, 0));
}

#[test]
fn poisoned_write_lock_returns_static_error_without_writing() {
    let (directory, state) = setup();
    let write_lock = AppDatabaseWriteLock::default();
    let poisoned = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        let _guard = write_lock.lock().expect("UI007_WRITE_LOCK_EXPECTED");
        panic!("UI007_PRIVATE_LOCK_SENTINEL");
    }));
    assert!(poisoned.is_err());

    let body = request_body(&SOURCE_ID, &DESTINATION_ID, "100", "home");
    let failure = create_transfer_from_request_for(&state, &write_lock, &body)
        .expect_err("UI007_POISONED_LOCK_MUST_FAIL");
    assert_eq!(failure, "TRANSFER_CREATE_FAILED");
    assert!(!failure.contains("PRIVATE_LOCK_SENTINEL"));
    assert_eq!(counts(directory.path()), (0, 0));
}

#[test]
fn audit_failure_rolls_back_and_recovers_for_a_valid_retry() {
    let (directory, state) = setup();
    let write_lock = AppDatabaseWriteLock::default();
    let connection = database::open_database(&directory.path().join("millani-artes.sqlite3"))
        .expect("UI007_DB_REOPEN_FAILED");
    connection
        .execute_batch(
            "CREATE TRIGGER main.ui007_fail_transfer_audit BEFORE INSERT ON audit_event WHEN NEW.operation='movement_transfer_create' BEGIN SELECT RAISE(FAIL, 'private transfer sql'); END;",
        )
        .expect("UI007_TRIGGER_CREATE_FAILED");
    drop(connection);

    let body = request_body(&SOURCE_ID, &DESTINATION_ID, "750", "factory");
    let failure = create_transfer_from_request_for(&state, &write_lock, &body)
        .expect_err("UI007_AUDIT_FAILURE_MUST_FAIL");
    assert_eq!(failure, "TRANSFER_CREATE_FAILED");
    assert!(!failure.contains("private transfer sql"));
    assert_eq!(counts(directory.path()), (0, 0));

    let connection = database::open_database(&directory.path().join("millani-artes.sqlite3"))
        .expect("UI007_DB_REOPEN_FAILED");
    connection
        .execute_batch("DROP TRIGGER main.ui007_fail_transfer_audit;")
        .expect("UI007_TRIGGER_DROP_FAILED");
    drop(connection);

    create_transfer_from_request_for(&state, &write_lock, &body).expect("UI007_RETRY_FAILED");
    assert_eq!(counts(directory.path()), (1, 1));
}
