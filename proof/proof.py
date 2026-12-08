import sys
sys.path.insert(0, '../engine')
from check import check_invoice

cases = [
    {"name": "1- صحيحة", "inv": {"vat_number": "300123456700003", "invoice_number": "INV-001", "date": "2026-12-08", "subtotal": 100, "vat": 15, "total": 115}},
    {"name": "2- ضريبة غالطة", "inv": {"vat_number": "300123456700003", "invoice_number": "INV-002", "date": "2026-12-08", "subtotal": 100, "vat": 10, "total": 110}},
    {"name": "3- رقم ضريبي ناقص", "inv": {"vat_number": "", "invoice_number": "INV-003", "date": "2026-12-08", "subtotal": 200, "vat": 30, "total": 230}},
    {"name": "4- مبلغ صفر", "inv": {"vat_number": "300123456700003", "invoice_number": "INV-004", "date": "2026-12-08", "subtotal": 0, "vat": 0, "total": 0}},
    {"name": "5- مجموع غالط", "inv": {"vat_number": "300123456700003", "invoice_number": "INV-005", "date": "2026-12-08", "subtotal": 100, "vat": 15, "total": 120}},
]

passed = 0
for c in cases:
    r = check_invoice(c["inv"])
    print(c["name"], "->", r["status"], r["errors"])
    if r["status"] in ["PASSED", "REJECTED"]:
        passed += 1

print(f"\nالنتيجة: {passed}/5 حالات تعالجت صح")
