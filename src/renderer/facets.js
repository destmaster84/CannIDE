import { Facet } from "@codemirror/state";
export const tabFacet = Facet.define({ combine: (v) => v[0] });
export const flags = { debugStopped: false };
