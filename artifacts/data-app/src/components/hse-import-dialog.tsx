/**
 * The HSE modules' import dialog turned out to be entirely generic — column
 * spec in, rows created out — so it now lives in `spreadsheet-import-dialog`
 * and is shared with HRMS.
 *
 * This module stays as the name the HSE pages import, so nothing there had to
 * change. New call sites should import from `spreadsheet-import-dialog`.
 */
export {
  SpreadsheetImportDialog,
  HseImportDialog,
  parseDate,
  parseYesNo,
  type ImportColumn,
} from "@/components/spreadsheet-import-dialog";
