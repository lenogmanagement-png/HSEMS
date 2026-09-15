import HseManpowerPage, { type ManpowerModuleConfig } from "./hse-manpower";
import {
  listHseManpowerDatabase,
  createHseManpowerDatabase,
  updateHseManpowerDatabase,
  archiveHseManpowerDatabase,
  unarchiveHseManpowerDatabase,
  deleteHseManpowerDatabase,
} from "@/lib/hse-manpower-database-api";

/**
 * Manpower Database — the same module as Manpower Plant Entry Monitoring,
 * over its own `hse_manpower_database` table. One page component serves both,
 * so a change to the form, register or import reaches them together.
 *
 * Nothing here feeds the HSE dashboard: routes/hseDashboard.ts reads
 * `hse_manpower` only, and this module's records live in their own table.
 */
const MANPOWER_DATABASE_CONFIG: ManpowerModuleConfig = {
  title: "Manpower Database",
  queryKey: "hse-manpower-database",
  importFileName: "HSE_Manpower_Database_Import_Template",
  api: {
    list: listHseManpowerDatabase,
    create: (input) => createHseManpowerDatabase(input as any),
    update: (id, input) => updateHseManpowerDatabase(id, input as any),
    archive: archiveHseManpowerDatabase,
    unarchive: unarchiveHseManpowerDatabase,
    remove: deleteHseManpowerDatabase,
  },
};

export default function HseManpowerDatabasePage() {
  return <HseManpowerPage config={MANPOWER_DATABASE_CONFIG} />;
}
