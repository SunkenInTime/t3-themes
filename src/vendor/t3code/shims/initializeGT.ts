// Local shim: sets GT up in English, as t3code's own apps do at startup. Since
// gt-i18n 12.0.0-samsara.21, `mSource` (which the vendored theme parser uses
// for its error text) throws until GT is initialized. The gallery has no
// locale switcher, so English source text is all it ever needs.
import { initializeGT } from "gt-i18n";

// Sets GT up before it returns its promise; English loads no catalog.
void initializeGT({ defaultLocale: "en" });
