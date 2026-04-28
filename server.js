'use strict';

const app = require('./app');
const { initDatabase } = require('./db');

const port = 3000;

async function start() {
  await initDatabase();

  app.listen(port, () => {
    console.log(`Server is listening on http://localhost:${port}`);
  });
}

start();