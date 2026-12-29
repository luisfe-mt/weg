// The fixed German of the weekly conversation card, bundled by Vite. Its shape is checked against
// schemas/partner-card.schema.json by `npm run validate`.
import card from "../../curriculum/shared/partner-card.json";
import type { PartnerCard } from "./types";

export const partnerCard: PartnerCard = card;
