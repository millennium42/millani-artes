#[derive(Clone, PartialEq, Eq)]
pub struct ProductOption {
    pub id: [u8; 16],
    pub name: String,
    pub description: String,
    pub suggested_price_cents: i64,
}

#[derive(Clone, PartialEq, Eq)]
pub struct CustomerOption {
    pub id: [u8; 16],
    pub name: String,
}

#[derive(Clone, PartialEq, Eq)]
pub struct SaleCatalog {
    pub products: Vec<ProductOption>,
    pub customers: Vec<CustomerOption>,
}

#[derive(Debug, PartialEq, Eq)]
pub struct ListSaleCatalogError;

impl std::fmt::Display for ListSaleCatalogError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str("sale catalog could not be read")
    }
}

impl std::error::Error for ListSaleCatalogError {}

pub trait SaleCatalogReadStore {
    type Error;

    fn read_sale_catalog(&self) -> Result<SaleCatalog, Self::Error>;
}

pub fn list_sale_catalog<S: SaleCatalogReadStore>(
    store: &S,
) -> Result<SaleCatalog, ListSaleCatalogError> {
    store.read_sale_catalog().map_err(|_| ListSaleCatalogError)
}

#[cfg(test)]
#[path = "list_sale_catalog_tests.rs"]
mod tests;
