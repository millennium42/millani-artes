use millani_artes::application::create_customer::{
    create_customer as create_customer_use_case, CreateCustomerError,
};
use millani_artes::infrastructure::customers::AdapterSqliteCustomerStore;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

pub(crate) struct CustomerSetupState {
    store: Mutex<AdapterSqliteCustomerStore>,
    app_data_dir: PathBuf,
}

impl CustomerSetupState {
    pub(crate) fn new(store: AdapterSqliteCustomerStore, app_data_dir: PathBuf) -> Self {
        Self {
            store: Mutex::new(store),
            app_data_dir,
        }
    }

    fn create_customer(&self, name: String, phone: Option<String>) -> Result<(), &'static str> {
        let mut store = self.store.lock().map_err(|_| "CUSTOMER_CREATE_FAILED")?;
        let mut ids = super::account_setup::SystemUuidGenerator;

        match create_customer_use_case(
            name,
            phone,
            &mut ids,
            &super::account_setup::SystemClock,
            &mut *store,
        ) {
            Ok(_) => Ok(()),
            Err(CreateCustomerError::InvalidName) => Err("CUSTOMER_NAME_INVALID"),
            Err(CreateCustomerError::InvalidPhone) => Err("CUSTOMER_PHONE_INVALID"),
            Err(CreateCustomerError::StoreFailed) => {
                if let Ok(recovered) = initialize_customer_store_at(&self.app_data_dir) {
                    *store = recovered;
                }
                Err("CUSTOMER_CREATE_FAILED")
            }
            Err(CreateCustomerError::IdGenerationFailed | CreateCustomerError::ClockFailed) => {
                Err("CUSTOMER_CREATE_FAILED")
            }
        }
    }
}

pub(crate) fn initialize_customer_store_at(
    app_data_dir: &Path,
) -> Result<AdapterSqliteCustomerStore, super::account_setup::StartupError> {
    super::account_setup::initialize_database_at(app_data_dir).map(AdapterSqliteCustomerStore::new)
}

struct CustomerRequestBody {
    name: String,
    phone: Option<String>,
}

fn parse_customer_request_body(
    body: &tauri::ipc::InvokeBody,
) -> Result<CustomerRequestBody, &'static str> {
    let tauri::ipc::InvokeBody::Json(value) = body else {
        return Err("CUSTOMER_INVALID");
    };
    let arguments = value.as_object().ok_or("CUSTOMER_INVALID")?;
    if arguments.len() != 2 {
        return Err("CUSTOMER_INVALID");
    }

    let name = arguments
        .get("name")
        .and_then(|value| value.as_str())
        .ok_or("CUSTOMER_INVALID")?
        .to_owned();
    let phone = match arguments.get("phone") {
        Some(value) if value.is_null() => None,
        Some(value) => Some(value.as_str().ok_or("CUSTOMER_INVALID")?.to_owned()),
        None => return Err("CUSTOMER_INVALID"),
    };

    Ok(CustomerRequestBody { name, phone })
}

pub(crate) fn create_customer_from_request_for(
    state: &CustomerSetupState,
    write_lock: &super::AppDatabaseWriteLock,
    body: &tauri::ipc::InvokeBody,
) -> Result<(), &'static str> {
    let request = parse_customer_request_body(body)?;
    let _write_guard = write_lock.lock().map_err(|_| "CUSTOMER_CREATE_FAILED")?;
    state.create_customer(request.name, request.phone)
}

#[tauri::command]
pub(crate) fn create_customer(
    state: tauri::State<'_, CustomerSetupState>,
    write_lock: tauri::State<'_, super::AppDatabaseWriteLock>,
    request: tauri::ipc::Request<'_>,
) -> Result<(), String> {
    create_customer_from_request_for(&state, &write_lock, request.body()).map_err(str::to_owned)
}

#[cfg(test)]
#[path = "customer_setup_tests.rs"]
mod tests;
