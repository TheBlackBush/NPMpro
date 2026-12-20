/** snake_case to camelCase for one name; an API payload's keys go through camelizeKeys (api/backend/caseConvert.js) */
export const camel = (s) => s.replaceAll(/_(?<c>[a-z])/gu, (...m) => m.at(-1).c.toUpperCase());
