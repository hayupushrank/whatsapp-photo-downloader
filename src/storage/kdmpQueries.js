/**
 * Backward-compatible barrel facade for modular `src/storage/kdmp/*` helpers.
 */
const normalize = require('./kdmp/normalize');
const identity = require('./kdmp/identity');
const queries = require('./kdmp/queries');
const mutations = require('./kdmp/mutations');
const sync = require('./kdmp/sync');

module.exports = {
    ...normalize,
    ...identity,
    ...queries,
    ...mutations,
    ...sync,
};
