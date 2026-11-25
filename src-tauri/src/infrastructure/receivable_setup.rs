use millani_artes::application::list_receivables::{
    list_open_receivables as list_open_receivables_use_case, ListOpenReceivablesError,
    OpenReceivableSummary,
};
use millani_artes::application::record_receivable_receipt::{
    record_receivable_receipt as record_receipt_use_case, RecordReceivableReceiptError,
};
use millani_artes::domain::{Context, ReceivableReceipt};
use millani_artes::infrastructure::receivable_due::AdapterSqliteReceivableDueReadStore;
use millani_artes::infrastructure::receivables::AdapterSqliteReceivableReceiptStore;
use rusqlite::Connection;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

pub(crate) struct ReceivableSetupState {
    store: Mutex<AdapterSqliteReceivableReceiptStore>,
    reader: Mutex<Connection>,
    app_data_dir: PathBuf,
}

impl ReceivableSetupState {
    pub(crate) fn new(
        store: AdapterSqliteReceivableReceiptStore,
        reader: Connection,
        app_data_dir: PathBuf,
    ) -> Self {
        Self {
            store: Mutex::new(store),
            reader: Mutex::new(reader),
            app_data_dir,
        }
    }

    fn recover_store(&self, store: &mut AdapterSqliteReceivableReceiptStore) {
        if let Ok(recovered) = initialize_receivable_receipt_store_at(&self.app_data_dir) {
            *store = recovered;
        }
    }

    fn recover_reader(&self, reader: &mut Connection) {
        if let Ok(recovered) = super::account_setup::initialize_database_at(&self.app_data_dir) {
            *reader = recovered;
        }
    }

    fn list_open(&self) -> Result<Vec<OpenReceivableSummary>, &'static str> {
        let mut reader = self.reader.lock().map_err(|_| "RECEIVABLE_LIST_FAILED")?;
        let store = AdapterSqliteReceivableDueReadStore::new(&reader);
        match list_open_receivables_use_case(&store) {
            Ok(receivables) => Ok(receivables),
            Err(ListOpenReceivablesError) => {
                self.recover_reader(&mut reader);
                Err("RECEIVABLE_LIST_FAILED")
            }
        }
    }

    fn record(
        &self,
        receivable_id: [u8; 16],
        receipt: ReceivableReceipt,
    ) -> Result<(), &'static str> {
        let mut store = self.store.lock().map_err(|_| "RECEIPT_FAILED")?;
        match record_receipt_use_case(
            receivable_id,
            receipt,
            &mut super::account_setup::SystemUuidGenerator,
            &super::account_setup::SystemClock,
            &mut *store,
        ) {
            Ok(_) => Ok(()),
            Err(RecordReceivableReceiptError::InvalidInput) => Err("RECEIPT_INVALID"),
            Err(RecordReceivableReceiptError::ReceivableNotFound) => Err("RECEIPT_NOT_FOUND"),
            Err(RecordReceivableReceiptError::AmountExceedsDue) => Err("RECEIPT_EXCEEDS_DUE"),
            Err(
                RecordReceivableReceiptError::IdGenerationFailed
                | RecordReceivableReceiptError::ClockFailed,
            ) => Err("RECEIPT_FAILED"),
            Err(RecordReceivableReceiptError::StoreFailed) => {
                self.recover_store(&mut store);
                Err("RECEIPT_FAILED")
            }
        }
    }
}

pub(crate) fn initialize_receivable_receipt_store_at(
    app_data_dir: &Path,
) -> Result<AdapterSqliteReceivableReceiptStore, super::account_setup::StartupError> {
    super::account_setup::initialize_database_at(app_data_dir)
        .map(AdapterSqliteReceivableReceiptStore::new)
}

pub(crate) type OpenReceivableWire = (Vec<u8>, Vec<u8>, String, String, String);

fn receivable_wire(receivable: OpenReceivableSummary) -> OpenReceivableWire {
    (
        receivable.receivable_id.to_vec(),
        receivable.sale_id.to_vec(),
        receivable.customer_name,
        receivable.due_at_ms.to_string(),
        receivable.remaining_due_cents.to_string(),
    )
}

pub(crate) fn list_open_receivables_for(
    state: &ReceivableSetupState,
    write_lock: &super::AppDatabaseWriteLock,
) -> Result<Vec<OpenReceivableWire>, &'static str> {
    let _write_guard = write_lock.lock().map_err(|_| "RECEIVABLE_LIST_FAILED")?;
    state
        .list_open()
        .map(|receivables| receivables.into_iter().map(receivable_wire).collect())
}

struct ReceiptRequest {
    receivable_id: [u8; 16],
    receipt: ReceivableReceipt,
}

fn parse_receipt_request(body: &tauri::ipc::InvokeBody) -> Result<ReceiptRequest, &'static str> {
    let tauri::ipc::InvokeBody::Json(value) = body else {
        return Err("RECEIPT_INVALID");
    };
    let arguments = value.as_object().ok_or("RECEIPT_INVALID")?;
    if arguments.len() != 4
        || !["receivableId", "accountId", "amountCents", "context"]
            .iter()
            .all(|key| arguments.contains_key(*key))
    {
        return Err("RECEIPT_INVALID");
    }
    let parse_id = |key: &str| -> Result<[u8; 16], &'static str> {
        let values = arguments
            .get(key)
            .and_then(|value| value.as_array())
            .ok_or("RECEIPT_INVALID")?;
        if values.len() != 16 {
            return Err("RECEIPT_INVALID");
        }
        let mut id = [0_u8; 16];
        for (byte, value) in id.iter_mut().zip(values) {
            *byte = value
                .as_u64()
                .filter(|value| *value <= u64::from(u8::MAX))
                .ok_or("RECEIPT_INVALID")? as u8;
        }
        Ok(id)
    };
    let amount_text = arguments
        .get("amountCents")
        .and_then(|value| value.as_str())
        .ok_or("RECEIPT_INVALID")?;
    if amount_text.is_empty() || !amount_text.bytes().all(|byte| byte.is_ascii_digit()) {
        return Err("RECEIPT_INVALID");
    }
    let amount_cents = amount_text.parse::<i64>().map_err(|_| "RECEIPT_INVALID")?;
    if amount_cents.to_string() != amount_text {
        return Err("RECEIPT_INVALID");
    }
    let context = arguments["context"].as_str().ok_or("RECEIPT_INVALID")?;
    Ok(ReceiptRequest {
        receivable_id: parse_id("receivableId")?,
        receipt: ReceivableReceipt {
            account_id: parse_id("accountId")?,
            amount_cents,
            context: Context::try_from(context).map_err(|_| "RECEIPT_INVALID")?,
        },
    })
}

pub(crate) fn record_receivable_receipt_from_request_for(
    state: &ReceivableSetupState,
    write_lock: &super::AppDatabaseWriteLock,
    body: &tauri::ipc::InvokeBody,
) -> Result<(), &'static str> {
    let request = parse_receipt_request(body)?;
    let _write_guard = write_lock.lock().map_err(|_| "RECEIPT_FAILED")?;
    state.record(request.receivable_id, request.receipt)
}

#[tauri::command]
pub(crate) fn list_open_receivables(
    state: tauri::State<'_, ReceivableSetupState>,
    write_lock: tauri::State<'_, super::AppDatabaseWriteLock>,
) -> Result<Vec<OpenReceivableWire>, String> {
    list_open_receivables_for(&state, &write_lock).map_err(str::to_owned)
}

#[tauri::command]
pub(crate) fn record_receivable_receipt(
    state: tauri::State<'_, ReceivableSetupState>,
    write_lock: tauri::State<'_, super::AppDatabaseWriteLock>,
    request: tauri::ipc::Request<'_>,
) -> Result<(), String> {
    record_receivable_receipt_from_request_for(&state, &write_lock, request.body())
        .map_err(str::to_owned)
}

#[cfg(test)]
#[path = "receivable_setup_tests.rs"]
mod tests;
