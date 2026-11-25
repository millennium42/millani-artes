use super::{
    list_sale_catalog, CustomerOption, ListSaleCatalogError, ProductOption, SaleCatalog,
    SaleCatalogReadStore,
};

struct CatalogStore {
    catalog: SaleCatalog,
    fails: bool,
}

impl SaleCatalogReadStore for CatalogStore {
    type Error = ();

    fn read_sale_catalog(&self) -> Result<SaleCatalog, Self::Error> {
        if self.fails {
            Err(())
        } else {
            Ok(self.catalog.clone())
        }
    }
}

#[test]
fn lists_only_the_minimal_product_and_customer_choices() {
    let catalog = SaleCatalog {
        products: vec![ProductOption {
            id: [1; 16],
            name: "Bolsa".to_owned(),
            description: "Tecido".to_owned(),
            suggested_price_cents: 1200,
        }],
        customers: vec![CustomerOption {
            id: [2; 16],
            name: "Ana".to_owned(),
        }],
    };
    let store = CatalogStore {
        catalog: catalog.clone(),
        fails: false,
    };

    assert!(list_sale_catalog(&store).unwrap() == catalog);
}

#[test]
fn hides_store_errors_behind_a_static_catalog_error() {
    let store = CatalogStore {
        catalog: SaleCatalog {
            products: Vec::new(),
            customers: Vec::new(),
        },
        fails: true,
    };

    assert!(matches!(
        list_sale_catalog(&store),
        Err(ListSaleCatalogError)
    ));
}
