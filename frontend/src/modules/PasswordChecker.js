/**
 * The password scoring library with its word lists (about 240 kB gzip), a chunk of its own: only import() it. The
 * password stays in the browser.
 */
import { ZxcvbnFactory } from "@zxcvbn-ts/core";
import { adjacencyGraphs, dictionary } from "@zxcvbn-ts/language-common";

const factory = new ZxcvbnFactory({ graphs: adjacencyGraphs, dictionary });

/**
 * @param   {string}   password
 * @param   {string[]} words  the account's own words
 * @returns {{ score: number, feedback: Object, sequence: Object[] }}
 */
export const check = (password, words) => factory.check(password, words);
