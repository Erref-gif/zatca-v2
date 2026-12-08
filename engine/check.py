def check_invoice(inv):
    errors = []
    if not inv.get("vat_number"):
        errors.append("الرقم الضريبي ناقص")
    if not inv.get("invoice_number"):
        errors.append("رقم الفاتورة ناقص")
    if not inv.get("date"):
        errors.append("تاريخ الفاتورة ناقص")
    total = inv.get("total", 0)
    vat = inv.get("vat", 0)
    subtotal = inv.get("subtotal", 0)
    if total <= 0:
        errors.append("المبلغ الكلي لازم يكون أكبر من 0")
    expected_vat = round(subtotal * 0.15, 2)
    if abs(vat - expected_vat) > 0.01:
        errors.append(f"الضريبة غالطة: لازم تكون {expected_vat} ماشي {vat}")
    if abs((subtotal + vat) - total) > 0.01:
        errors.append("المجموع غالط: subtotal + vat لازم يساوي total")
    if errors:
        return {"status": "REJECTED", "errors": errors}
    return {"status": "PASSED", "errors": []}

if __name__ == "__main__":
    good = {"vat_number": "300123456700003", "invoice_number": "INV-001", "date": "2026-12-08", "subtotal": 100, "vat": 15, "total": 115}
    print("فاتورة صحيحة:", check_invoice(good))
    bad = {"vat_number": "", "invoice_number": "INV-002", "date": "2026-12-08", "subtotal": 100, "vat": 10, "total": 115}
    print("فاتورة غالطة:", check_invoice(bad))
