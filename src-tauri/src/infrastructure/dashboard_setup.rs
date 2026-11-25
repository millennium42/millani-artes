use crate::infrastructure::{account_setup, AppDatabaseWriteLock};
use millani_artes::application::{
    calculate_context_result::calculate_context_result,
    calculate_home_expenses::calculate_home_expenses, list_account_balances::list_account_balances,
    list_month_sales::list_month_sale_cents, list_payables::list_payables_cents,
    list_receivables::list_receivable_due_cents, list_today_entries::list_today_entry_cents,
    list_today_exits::list_today_exit_cents,
};
use millani_artes::domain::ports::Clock;
use millani_artes::domain::Context;
use millani_artes::infrastructure::accounts::AdapterSqliteAccountStore;
use millani_artes::infrastructure::movements::AdapterSqliteMovementStore;
use millani_artes::infrastructure::payable_due::AdapterSqlitePayableObligationsReadStore;
use millani_artes::infrastructure::receivable_due::AdapterSqliteReceivableDueReadStore;
use millani_artes::infrastructure::sales::AdapterSqliteSaleStore;
use rusqlite::{Connection, OpenFlags};
use std::path::PathBuf;
use std::time::SystemTime;

pub(crate) type DashboardAccountWire = (String, String);
pub(crate) type DashboardSnapshotWire = (
    String,
    Vec<DashboardAccountWire>,
    String,
    String,
    String,
    String,
    String,
    String,
    String,
);

pub(crate) struct DashboardSetupState {
    app_data_dir: PathBuf,
}

impl DashboardSetupState {
    pub(crate) fn new(app_data_dir: PathBuf) -> Self {
        Self { app_data_dir }
    }
}

#[derive(Clone, Copy)]
struct SnapshotClock(SystemTime);

impl Clock for SnapshotClock {
    fn now(&self) -> SystemTime {
        self.0
    }
}

fn open_dashboard_read_connection(state: &DashboardSetupState) -> Result<Connection, &'static str> {
    let connection = Connection::open_with_flags(
        state.app_data_dir.join(account_setup::DATABASE_FILE_NAME),
        OpenFlags::SQLITE_OPEN_READ_ONLY,
    )
    .map_err(|_| "DASHBOARD_LOAD_FAILED")?;
    connection
        .pragma_update(None, "query_only", true)
        .map_err(|_| "DASHBOARD_LOAD_FAILED")?;
    Ok(connection)
}

pub(crate) fn read_dashboard_snapshot_for(
    state: &DashboardSetupState,
    write_lock: &AppDatabaseWriteLock,
) -> Result<DashboardSnapshotWire, &'static str> {
    let _guard = write_lock.lock().map_err(|_| "DASHBOARD_LOAD_FAILED")?;
    let account_store = AdapterSqliteAccountStore::new(open_dashboard_read_connection(state)?);
    let movement_store = AdapterSqliteMovementStore::new(open_dashboard_read_connection(state)?);
    let account_balances = list_account_balances(&account_store, &movement_store)
        .map_err(|_| "DASHBOARD_LOAD_FAILED")?;
    let total_balance = account_balances
        .iter()
        .try_fold(0_i128, |sum, account| {
            sum.checked_add(i128::from(account.balance_cents))
        })
        .and_then(|sum| i64::try_from(sum).ok())
        .ok_or("DASHBOARD_LOAD_FAILED")?;
    let account_balances = account_balances
        .into_iter()
        .map(|balance| (balance.account.name, balance.balance_cents.to_string()))
        .collect();

    let clock = SnapshotClock(SystemTime::now());
    let today_entries =
        list_today_entry_cents(&clock, &movement_store).map_err(|_| "DASHBOARD_LOAD_FAILED")?;
    let today_exits =
        list_today_exit_cents(&clock, &movement_store).map_err(|_| "DASHBOARD_LOAD_FAILED")?;
    let month_sales = list_month_sale_cents(
        &clock,
        &AdapterSqliteSaleStore::new(open_dashboard_read_connection(state)?),
    )
    .map_err(|_| "DASHBOARD_LOAD_FAILED")?;
    let obligations = open_dashboard_read_connection(state)?;
    let receivable_due =
        list_receivable_due_cents(&AdapterSqliteReceivableDueReadStore::new(&obligations))
            .map_err(|_| "DASHBOARD_LOAD_FAILED")?;
    let payable_due =
        list_payables_cents(&AdapterSqlitePayableObligationsReadStore::new(&obligations))
            .map_err(|_| "DASHBOARD_LOAD_FAILED")?;
    let factory_result = calculate_context_result(&Context::Factory, &movement_store)
        .map_err(|_| "DASHBOARD_LOAD_FAILED")?;
    let home_expenses =
        calculate_home_expenses(&movement_store).map_err(|_| "DASHBOARD_LOAD_FAILED")?;

    Ok((
        total_balance.to_string(),
        account_balances,
        today_entries.to_string(),
        today_exits.to_string(),
        month_sales.to_string(),
        receivable_due.to_string(),
        payable_due.to_string(),
        factory_result.to_string(),
        home_expenses.to_string(),
    ))
}

#[tauri::command]
pub(crate) fn read_dashboard_snapshot(
    state: tauri::State<'_, DashboardSetupState>,
    write_lock: tauri::State<'_, AppDatabaseWriteLock>,
) -> Result<DashboardSnapshotWire, &'static str> {
    read_dashboard_snapshot_for(&state, &write_lock)
}

#[cfg(test)]
#[path = "dashboard_setup_tests.rs"]
mod tests;
