use crate::domain::sum_nonnegative_receivable_due_cents;
use std::fmt;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct OpenReceivableSummary {
    pub receivable_id: [u8; 16],
    pub sale_id: [u8; 16],
    pub customer_name: String,
    pub due_at_ms: i64,
    pub remaining_due_cents: i64,
}

#[derive(Debug)]
pub struct ListReceivableDueError;

impl fmt::Display for ListReceivableDueError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("receivable total could not be read")
    }
}

impl std::error::Error for ListReceivableDueError {}

pub trait ReceivableDueReadStore {
    type Error;

    fn read_remaining_receivable_due_cents(&self) -> Result<Vec<i64>, Self::Error>;
}

pub trait OpenReceivableReadStore {
    type Error;

    fn read_open_receivables(&self) -> Result<Vec<OpenReceivableSummary>, Self::Error>;
}

#[derive(Debug)]
pub struct ListOpenReceivablesError;

impl fmt::Display for ListOpenReceivablesError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("open receivables could not be read")
    }
}

impl std::error::Error for ListOpenReceivablesError {}

pub fn list_open_receivables<S: OpenReceivableReadStore>(
    store: &S,
) -> Result<Vec<OpenReceivableSummary>, ListOpenReceivablesError> {
    let mut receivables = store
        .read_open_receivables()
        .map_err(|_| ListOpenReceivablesError)?;
    if receivables
        .iter()
        .any(|receivable| receivable.remaining_due_cents < 0)
    {
        return Err(ListOpenReceivablesError);
    }
    receivables.retain(|receivable| receivable.remaining_due_cents > 0);
    Ok(receivables)
}

pub fn list_receivable_due_cents<S: ReceivableDueReadStore>(
    store: &S,
) -> Result<i64, ListReceivableDueError> {
    let amounts = store
        .read_remaining_receivable_due_cents()
        .map_err(|_| ListReceivableDueError)?;

    sum_nonnegative_receivable_due_cents(&amounts).map_err(|_| ListReceivableDueError)
}

#[cfg(test)]
#[path = "list_receivables_tests.rs"]
mod tests;
