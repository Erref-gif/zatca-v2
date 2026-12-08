from datetime import datetime
import sys
sys.path.insert(0, '.')
from check import check_invoice

def approve(inv, partner="Partner-01"):
    r = check_invoice(inv)
    if r["status"] != "PASSED":
        print("ما نقدرش نوافقو، الفاتورة مرفوضة:", r["errors"])
        return
    now = datetime.now().strftime("%Y-%m-%d %H:%M")
    msg = f"✅ موافقة الشريك {partner}\nفاتورة {inv['invoice_number']} - المبلغ {inv['total']}\nالتاريخ: {now}\nجاهزة للإرسال إلى ZATCA"
    print(msg)
    with open("../proof/approvals.log", "a") as f:
        f.write(msg + "\n---\n")
    print("\nتم الحفظ في proof/approvals.log")

# تجربة
inv = {"vat_number": "300123456700003", "invoice_number": "INV-001", "date": "2026-12-08", "subtotal": 100, "vat": 15, "total": 115}
approve(inv)
