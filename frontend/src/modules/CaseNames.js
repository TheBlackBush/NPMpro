/** snake_case to camelCase for one name; the keys of an API payload go through `camelizeKeys` (api/backend/caseConvert.js) */
export const camel = (s) => s.replaceAll(/_(?<c>[a-z])/gu, (...m) => m.at(-1).c.toUpperCase());
