pub(crate) mod account_setup;
pub(crate) mod category_setup;
pub(crate) mod customer_setup;
pub(crate) mod dashboard_setup;
pub(crate) mod entry_setup;
pub(crate) mod exit_setup;
pub(crate) mod product_setup;
pub(crate) mod receivable_setup;
pub(crate) mod recurrence_setup;
pub(crate) mod sale_return_setup;
pub(crate) mod sale_setup;
pub(crate) mod transfer_setup;

use std::io::Write;
use std::sync::{LockResult, Mutex, MutexGuard};

use crate::application::Failure;
use tauri::Manager;

#[derive(Default)]
pub(crate) struct AppDatabaseWriteLock(Mutex<()>);

impl AppDatabaseWriteLock {
    pub(crate) fn lock(&self) -> LockResult<MutexGuard<'_, ()>> {
        self.0.lock()
    }
}

pub(crate) fn startup() -> tauri::Result<()> {
    tauri::Builder::default()
        .setup(|app| {
            let data_dir = app
                .path()
                .app_local_data_dir()
                .map_err(|_| account_setup::StartupError)?;
            let account_store = account_setup::initialize_account_store_at(&data_dir)?;
            let category_store = category_setup::initialize_category_store_at(&data_dir)?;
            let entry_store = entry_setup::initialize_entry_store_at(&data_dir)?;
            let exit_store = exit_setup::initialize_exit_store_at(&data_dir)?;
            let transfer_store = transfer_setup::initialize_transfer_store_at(&data_dir)?;
            let product_store = product_setup::initialize_product_store_at(&data_dir)?;
            let customer_store = customer_setup::initialize_customer_store_at(&data_dir)?;
            let sale_store = sale_setup::initialize_sale_store_at(&data_dir)?;
            let receivable_store =
                receivable_setup::initialize_receivable_receipt_store_at(&data_dir)?;
            let receivable_reader = account_setup::initialize_database_at(&data_dir)?;
            let recurrence_state = recurrence_setup::initialize_recurrence_setup_at(&data_dir)?;
            let sale_return_state = sale_return_setup::SaleReturnSetupState::new(data_dir.clone());
            app.manage(AppDatabaseWriteLock::default());
            app.manage(account_setup::AccountSetupState::new(
                account_store,
                data_dir.clone(),
            ));
            app.manage(category_setup::CategorySetupState::new(
                category_store,
                data_dir.clone(),
            ));
            app.manage(entry_setup::EntrySetupState::new(
                entry_store,
                data_dir.clone(),
            ));
            app.manage(exit_setup::ExitSetupState::new(
                exit_store,
                data_dir.clone(),
            ));
            app.manage(transfer_setup::TransferSetupState::new(
                transfer_store,
                data_dir.clone(),
            ));
            app.manage(product_setup::ProductSetupState::new(
                product_store,
                data_dir.clone(),
            ));
            app.manage(customer_setup::CustomerSetupState::new(
                customer_store,
                data_dir.clone(),
            ));
            app.manage(sale_setup::SaleSetupState::new(
                sale_store,
                data_dir.clone(),
            ));
            app.manage(receivable_setup::ReceivableSetupState::new(
                receivable_store,
                receivable_reader,
                data_dir.clone(),
            ));
            app.manage(recurrence_state);
            app.manage(sale_return_state);
            app.manage(dashboard_setup::DashboardSetupState::new(data_dir));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            account_setup::create_account,
            category_setup::create_category,
            entry_setup::list_accounts,
            entry_setup::create_entry,
            exit_setup::create_exit,
            transfer_setup::create_transfer,
            product_setup::create_product,
            customer_setup::create_customer,
            sale_setup::list_sale_catalog,
            sale_setup::add_product_sale_item,
            sale_setup::add_free_sale_item,
            sale_setup::read_sale,
            sale_setup::remove_sale_item,
            sale_setup::finalize_sale,
            receivable_setup::list_open_receivables,
            receivable_setup::record_receivable_receipt,
            recurrence_setup::list_recurrence_period,
            recurrence_setup::create_fixed_recurrence,
            recurrence_setup::create_variable_recurrence,
            recurrence_setup::generate_fixed_obligation,
            recurrence_setup::generate_variable_obligation,
            recurrence_setup::supply_obligation_amount,
            recurrence_setup::mark_obligation_overdue,
            recurrence_setup::pay_recurrence,
            sale_return_setup::list_returnable_sales,
            sale_return_setup::record_sale_return,
            sale_return_setup::record_sale_refund,
            sale_return_setup::preview_sale_cancellation,
            sale_return_setup::cancel_paid_sale,
            dashboard_setup::read_dashboard_snapshot
        ])
        .run(tauri::generate_context!())
}

pub(crate) fn emit_failure(failure: Failure) {
    let record: &[u8] = match failure {
        Failure::Startup => {
            b"{\"level\":\"error\",\"operation\":\"startup\",\"code\":\"TAURI_STARTUP_FAILED\"}\n"
        }
        Failure::Panic => {
            b"{\"level\":\"error\",\"operation\":\"runtime\",\"code\":\"INTERNAL_PANIC\"}\n"
        }
    };
    // A missing sink discards the safe record; never print the original error.
    let _ = std::io::stderr().lock().write_all(record);
}

#[cfg(test)]
#[path = "exit_setup_tests.rs"]
mod exit_setup_tests;

#[cfg(test)]
#[path = "sale_return_setup_tests.rs"]
mod sale_return_setup_tests;

#[cfg(test)]
#[path = "transfer_setup_tests.rs"]
mod transfer_setup_tests;
