# Finance mosaix (Legacy, Python/Streamlit)

Dieser Ordner enthält den Stand vor der Neuentwicklung (bis v0.2.0): Python-Paket, Streamlit-Dashboard und Electron-Hülle.
Er bleibt lauffähig, bis die neue Version ihn ablöst.

    cd legacy
    python -m venv .venv && source .venv/bin/activate
    python -m pip install -e .[test]
    python -m pytest
    python start_dashboard.py
