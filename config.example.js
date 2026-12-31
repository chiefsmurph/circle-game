// Copy to config.js (gitignored) to use a Postgres database. Without it, or with DATABASE_URL unset, the game keeps
// the score list in memory. DATABASE_URL (env) is also accepted instead of this file.
module.exports = {
  pgConfig: {
    host: 'localhost',
    port: 5432,
    user: 'circle',
    password: 'change-me',
    database: 'circle',
    // ssl: { rejectUnauthorized: false },
  },
};
