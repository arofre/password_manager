
'use strict';

const express = require('express');
require('express-async-errors')

const app = express();
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use('/', require('./server/routes/index'));

app.use((req, res) => {
    res.status(404).json({ error: 'Not found' });
});

module.exports = app;