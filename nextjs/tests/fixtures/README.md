# XML fixtures

All files are small, synthetic UBL 2.1 invoices. They contain no real customer data and
are not a claim of market-wide coverage. Each file targets one check in
`tests/xml-parser.test.mjs`.

| Fixture | Purpose | Expected status |
| --- | --- | --- |
| `valid-standard.xml` | 100 net, 15% VAT, 115 total | `passed` |
| `valid-three-lines.xml` | three lines, per-line rounding | `passed` |
| `discount-10.xml` | document-level discount 10 | `passed` |
| `shipping-10.xml` | document-level charge 10 | `passed` |
| `line-discount-10.xml` | line-level discount 10 | `passed` |
| `zero-rated-export.xml` | category Z at 0% | `passed` |
| `zero-rated-exempt.xml` | category E at 0% | `passed` |
| `prefix-variant.xml` | prefixed `inv:Invoice` root, buyer VAT | `passed` |
| `wrong-total-110.xml` | declared total 110 instead of 115 | `rejected-total` |
| `wrong-tax-10.xml` | declared VAT 10 instead of 15 | `rejected-vat` |
| `missing-seller-vat.xml` | no seller VAT number | `needs_review` |
| `mixed-categories.xml` | 15% and 0% on one invoice | `needs_review` |
| `malformed.xml` | unclosed markup | `invalid_file` |
| `doctype-entity.xml` | DOCTYPE with external ENTITY | `invalid_file` |
| `wrong-namespace.xml` | root named Invoice, wrong namespace URI | `invalid_file` |
| `credit-note.xml` | UBL CreditNote | `unsupported` |
| `invoice-type-381.xml` | InvoiceTypeCode 381 | `unsupported` |
| `usd-currency.xml` | USD amounts | `unsupported` |
| `tax-currency-usd.xml` | TaxCurrencyCode USD while document currency is SAR | `unsupported` |
| `duplicate-currency-conflict.xml` | DocumentCurrencyCode SAR then USD | `invalid_file` |
| `duplicate-invoice-type-conflict.xml` | InvoiceTypeCode 388 then 381 | `invalid_file` |
| `charge-indicator-1.xml` | xsd:boolean `ChargeIndicator` = 1 | `passed` |
| `charge-indicator-0.xml` | xsd:boolean `ChargeIndicator` = 0 | `passed` |
| `missing-buyer.xml` | no AccountingCustomerParty | `needs_review` |
| `missing-tax-subtotal.xml` | TaxTotal without TaxSubtotal | `needs_review` |

The >5MB case is generated inside the test so the repository does not carry a large
binary-like blob. The duplicate-invoice case reuses `valid-standard.xml` twice: duplicate
detection belongs to persistence, not to the parser.
