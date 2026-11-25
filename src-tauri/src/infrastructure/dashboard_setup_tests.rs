use super::{open_dashboard_read_connection, read_dashboard_snapshot_for, DashboardSetupState};
use crate::infrastructure::{account_setup, AppDatabaseWriteLock};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};

static NEXT_TEMP_DIRECTORY: AtomicU64 = AtomicU64::new(0);

struct TestDirectory(PathBuf);

impl TestDirectory {
    fn new() -> Self {
        let root = std::fs::canonicalize(std::env::temp_dir()).unwrap();
        let id = NEXT_TEMP_DIRECTORY.fetch_add(1, Ordering::Relaxed);
        let path = root.join(format!("millani-dashboard-{}-{id}", std::process::id()));
        std::fs::create_dir(&path).unwrap();
        assert_eq!(std::fs::canonicalize(&path).unwrap(), path);
        Self(path)
    }
}

impl Drop for TestDirectory {
    fn drop(&mut self) {
        if self.0.parent() == std::fs::canonicalize(std::env::temp_dir()).ok().as_deref()
            && std::fs::canonicalize(&self.0).ok().as_deref() == Some(self.0.as_path())
        {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }
}

#[test]
fn snapshot_projects_all_existing_read_models_from_query_only_database() {
    let directory = TestDirectory::new();
    let connection = account_setup::initialize_database_at(&directory.0).unwrap();
    connection
        .execute(
            "INSERT INTO main.accounts(id,name,account_type,initial_balance_cents) VALUES(?1,'Conta sintética','cash',10225)",
            [[0x01_u8; 16].as_slice()],
        )
        .unwrap();
    drop(connection);

    let state = DashboardSetupState::new(directory.0.clone());
    let reader = open_dashboard_read_connection(&state).unwrap();
    assert_eq!(
        reader
            .pragma_query_value(None, "query_only", |row| row.get::<_, i64>(0))
            .unwrap(),
        1
    );
    assert!(reader
        .execute(
            "CREATE TABLE main.forbidden_dashboard_write(id INTEGER)",
            []
        )
        .is_err());
    drop(reader);

    let snapshot = read_dashboard_snapshot_for(&state, &AppDatabaseWriteLock::default()).unwrap();
    assert_eq!(
        snapshot,
        (
            "10225".to_owned(),
            vec![("Conta sintética".to_owned(), "10225".to_owned())],
            "0".to_owned(),
            "0".to_owned(),
            "0".to_owned(),
            "0".to_owned(),
            "0".to_owned(),
            "0".to_owned(),
            "0".to_owned(),
        )
    );
}

#[test]
fn missing_database_returns_only_the_static_dashboard_error() {
    let directory = TestDirectory::new();
    let state = DashboardSetupState::new(directory.0.join("missing"));

    assert!(matches!(
        read_dashboard_snapshot_for(&state, &AppDatabaseWriteLock::default()),
        Err("DASHBOARD_LOAD_FAILED")
    ));
}
