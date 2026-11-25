use super::{
    list_open_receivables, list_receivable_due_cents, ListOpenReceivablesError,
    ListReceivableDueError, OpenReceivableReadStore, OpenReceivableSummary, ReceivableDueReadStore,
};
use std::cell::{Cell, RefCell};

struct FakeStore {
    result: RefCell<Option<Result<Vec<i64>, &'static str>>>,
    calls: Cell<usize>,
}

impl FakeStore {
    fn new(result: Result<Vec<i64>, &'static str>) -> Self {
        Self {
            result: RefCell::new(Some(result)),
            calls: Cell::new(0),
        }
    }
}

impl ReceivableDueReadStore for FakeStore {
    type Error = &'static str;

    fn read_remaining_receivable_due_cents(&self) -> Result<Vec<i64>, Self::Error> {
        self.calls.set(self.calls.get() + 1);
        self.result.borrow_mut().take().expect("one store read")
    }
}

fn assert_error(result: Result<i64, ListReceivableDueError>) {
    let error = match result {
        Err(error) => error,
        Ok(_) => panic!("expected opaque dashboard error"),
    };
    assert_eq!(format!("{error:?}"), "ListReceivableDueError");
    assert_eq!(format!("{error}"), "receivable total could not be read");
    assert!(std::error::Error::source(&error).is_none());
}

#[test]
fn list_reads_store_once_and_sums_current_due_amounts() {
    let store = FakeStore::new(Ok(vec![0, 1_500, 3_000]));

    assert_eq!(list_receivable_due_cents(&store).unwrap(), 4_500);
    assert_eq!(store.calls.get(), 1);
}

#[test]
fn empty_receivables_project_zero() {
    let store = FakeStore::new(Ok(vec![]));

    assert_eq!(list_receivable_due_cents(&store).unwrap(), 0);
    assert_eq!(store.calls.get(), 1);
}

#[test]
fn store_invalid_amount_and_overflow_errors_are_opaque_without_partial_total() {
    let store = FakeStore::new(Err("private SQL detail"));
    assert_error(list_receivable_due_cents(&store));

    for amounts in [vec![1_500, -1, 3_000], vec![i64::MAX, 1]] {
        let store = FakeStore::new(Ok(amounts));
        assert_error(list_receivable_due_cents(&store));
    }
}

struct OpenFakeStore(Result<Vec<OpenReceivableSummary>, &'static str>);

impl OpenReceivableReadStore for OpenFakeStore {
    type Error = &'static str;

    fn read_open_receivables(&self) -> Result<Vec<OpenReceivableSummary>, Self::Error> {
        match &self.0 {
            Ok(rows) => Ok(rows.clone()),
            Err(error) => Err(error),
        }
    }
}

fn summary(id: u8, remaining_due_cents: i64) -> OpenReceivableSummary {
    OpenReceivableSummary {
        receivable_id: [id; 16],
        sale_id: [id + 1; 16],
        customer_name: format!("Cliente {id}"),
        due_at_ms: 1_800_000_000_000,
        remaining_due_cents,
    }
}

#[test]
fn open_list_excludes_settled_rows_and_preserves_the_due_snapshot() {
    let rows = [summary(1, 0), summary(2, 500), summary(3, 1_000)];
    let store = OpenFakeStore(Ok(rows[0..].to_vec()));

    assert_eq!(
        list_open_receivables(&store).unwrap(),
        vec![summary(2, 500), summary(3, 1_000)]
    );
}

#[test]
fn open_list_errors_are_static_and_negative_due_is_rejected() {
    let error = list_open_receivables(&OpenFakeStore(Err("private SQL")))
        .expect_err("store errors must be hidden");
    assert_eq!(format!("{error:?}"), "ListOpenReceivablesError");
    assert_eq!(format!("{error}"), "open receivables could not be read");
    assert!(std::error::Error::source(&error).is_none());

    assert!(list_open_receivables(&OpenFakeStore(Ok(vec![summary(1, -1)]))).is_err());
}

fn assert_open_error(result: Result<Vec<OpenReceivableSummary>, ListOpenReceivablesError>) {
    let error = result.expect_err("invalid open receivables must fail closed");
    assert_eq!(format!("{error}"), "open receivables could not be read");
}

#[test]
fn open_list_rejects_negative_due_without_partial_rows() {
    assert_open_error(list_open_receivables(&OpenFakeStore(Ok(vec![
        summary(1, 500),
        summary(2, -1),
    ]))));
}
