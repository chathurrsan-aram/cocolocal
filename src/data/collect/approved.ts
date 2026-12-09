// The shop-approved collection price list goes here, and nowhere else.
//
// Until it exists, live mode stays closed (see liveGate in src/lib/collect/catalogue.ts):
// the demo runs on the clearly labelled sample list in fixture.ts instead.
// When the dated list is approved, export it below with fixture: false, its approvals
// filled in and every item's price, pack size, barcode and allergen details checked.
import type { CollectCatalogue } from '../../lib/collect/catalogue.ts';

export const approvedCatalogue: CollectCatalogue | null = null;
