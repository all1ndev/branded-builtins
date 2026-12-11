// What only the lib copies do: a branded overload replaces the original with the same parameters
// instead of joining it, so a method reflected through its last overload keeps the brand.
import type * as B from "@all1ndev/branded-builtins";

declare const raw: string;

raw.search.call(raw, /x/) satisfies B.SafeInteger;
({}) as ReturnType<typeof raw.search> satisfies B.SafeInteger;
