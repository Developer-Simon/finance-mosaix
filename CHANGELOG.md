# Changelog

## [0.3.0](https://github.com/Developer-Simon/finance-mosaix/compare/v0.2.0...v0.3.0) (2026-12-20)


### Features

* bookings with splits, counter-bookings, undo and an Excel-like grid ([#18](https://github.com/Developer-Simon/finance-mosaix/issues/18)) ([d95c647](https://github.com/Developer-Simon/finance-mosaix/commit/d95c6472ca8373243b3d3f1ed8c9da7476ba386f))
* **electron:** overhaul the desktop app with bundled runtime and new logo ([#13](https://github.com/Developer-Simon/finance-mosaix/issues/13)) ([ee196d5](https://github.com/Developer-Simon/finance-mosaix/commit/ee196d5227c62570926358c445a2eafbf87a0d07))
* **export:** create yearly Excel ledgers that import back ([#21](https://github.com/Developer-Simon/finance-mosaix/issues/21)) ([88b7c36](https://github.com/Developer-Simon/finance-mosaix/commit/88b7c368d40c1a657abf780b6671a18636653837))
* **import:** import Excel ledgers with a three-way reconcile ([#19](https://github.com/Developer-Simon/finance-mosaix/issues/19)) ([c318761](https://github.com/Developer-Simon/finance-mosaix/commit/c31876140b106b5a4ce5c0edec6998e34223071d))
* **reports:** overview, trend and cash flow pages ([#20](https://github.com/Developer-Simon/finance-mosaix/issues/20)) ([82149ab](https://github.com/Developer-Simon/finance-mosaix/commit/82149ab13224043d5b5745e2668447f481f8e455))
* rewrite foundation with core, server and desktop shell ([#15](https://github.com/Developer-Simon/finance-mosaix/issues/15)) ([dbdc49d](https://github.com/Developer-Simon/finance-mosaix/commit/dbdc49d6e9c5bf5befac09311cfd16ca860891e4))
* **shell:** settings dialog with theme and language, and a new lock screen ([#27](https://github.com/Developer-Simon/finance-mosaix/issues/27)) ([0ae3605](https://github.com/Developer-Simon/finance-mosaix/commit/0ae3605a5d71ec61a187d8216f46d7ae286dc6e9))
* ship a Windows installer and a Flatpak repo with each release ([#22](https://github.com/Developer-Simon/finance-mosaix/issues/22)) ([177f54b](https://github.com/Developer-Simon/finance-mosaix/commit/177f54bdabed75c780538fe15dfe91618464afa2))
* **ui:** align the app with the design draft ([#26](https://github.com/Developer-Simon/finance-mosaix/issues/26)) ([edf44b3](https://github.com/Developer-Simon/finance-mosaix/commit/edf44b3f5d82244ac1673f2feb0ab7697a13625e))


### Bug Fixes

* add x86_64-linux platform to Gemfile.lock to fix Jekyll CI build ([#9](https://github.com/Developer-Simon/finance-mosaix/issues/9)) ([e7ab547](https://github.com/Developer-Simon/finance-mosaix/commit/e7ab54723ad8f3cf991242fe3ac45ff85fb47d0d))
* **import:** accept account names spelled with different case ([#23](https://github.com/Developer-Simon/finance-mosaix/issues/23)) ([6b126c7](https://github.com/Developer-Simon/finance-mosaix/commit/6b126c7f874efdb3664c12d32e6faa1a716c07bd))

## Changelog

All notable changes to this project will be documented in this file.

## [0.2.0](https://github.com/Developer-Simon/finance-mosaix/releases/tag/v0.2.0) - 2026-07-15

### Features

- Add onboarding support and improved documentation for the finance dashboard.

### Fixes

- Fix timeline query to include latest values on dates without snapshots.

## [0.1.0](https://github.com/Developer-Simon/finance-mosaix/releases/tag/v0.1.0) - 2026-07-14

### Features

- Add history and skip support.
- Add auto skipping based on history.
- Add finance database tool.
- Add Streamlit application for the finance database.
- Make the dashboard start script open the browser and terminate with the terminal session.
- Add table visualizations.
- Create a data edit visualization.
- Add all pools to the timeline.
- Add a main function menu.
- Add merge tool support for Accounts.
- Add diff viewer for merge editor changes.
- Extend the merge editor to work across all data pools.
- Extend the data editor to select from all pools.
- Add selection to the merge editor diff table.
- Add the data creator.
- Prefill existing stock data in the data creator.
- Update the former pyplot timeline to a native Streamlit plot.
- Add a native spending chart.
- Update the goods data creator to use prefilled tables.
- Add data normalization for goods.
- Add account balances as a common balance base and monitoring tool.
- Add total line and logarithmic scale to the timeline chart.
- Add a settings page with software info details.
- Introduce a home page for quick data overview.
- Add application modes for simpler and expert function display.
- Add a balances chart.
- Add charts from the legacy pyplot implementation.
- Add full chart coverage for the dashboard.
- Add pool selection for charts.
- Add a metrics page for monthly pool summaries.
- Add an ignore option for notifications.
- Add ability to change stock quantity in the stocks data creator.
- Make the stocks data creator fetch information near the snapshot date.
- Add filter support for zero balances.

### Fixes

- Fix spending visualization issues.
- Fix euro-to-dollar conversion and selector visibility.
- Fix account detection when the account is not working.
- Fix goods depreciation calculation in the data creator.
- Fix current value import for goods in the import tool.
- Fix interest data creator IDs not being applied.
- Fix data organizer cash creation flow.
- Fix the data organizer preview for cash-derived balances.
- Fix renamed Export mode to Expert mode.
- Fix settings not applying to the home page.
- Fix account balances selection and creation in the data creator.
- Fix prefilled values in the data creator.
- Fix restoration of pyplot charts.
- Fix the broken stocks position query.
- Fix the import mechanism to catch the "sparen" term.
- Fix database connection closure while the app is running.
- Fix previous price sourcing for stocks in the data creator.
- Fix stocks quantity updates in the data creator.
