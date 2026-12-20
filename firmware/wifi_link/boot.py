# PycoBlocks Wi-Fi（試作）：電源を入れたら家の Wi-Fi と中継につなぐ。
# 失敗しても USB の対話モードと main.py はふつうに動く。
try:
    import pyco_link
    pyco_link.start()
except Exception as e:
    print('[pyco] Wi-Fi なしで続けます:', e)
