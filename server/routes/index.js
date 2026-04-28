'use strict';

const express = require('express');
const routes = express.Router();

const { pool } = require('../../db');

const crypto = require('crypto');
const argon2 = require('argon2');

async function hashPassword(password) {
  return await argon2.hash(password, {
    type: argon2.argon2id
  });
}


async function getCryptoKey(masterPassword, salt) {
    return await argon2.hash(masterPassword, {
        type: argon2.argon2id,
        salt,
        raw: true,
        hashLength: 32,
        memoryCost: 19456,
        timeCost: 2,
        parallelism: 1
    });
}

async function encrypt(text, key) {
    const iv = crypto.randomBytes(12);

    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);

    let encrypted = cipher.update(text, 'utf8', 'hex');
    encrypted += cipher.final('hex');

    const tag = cipher.getAuthTag();

    return {
        encryptedData: encrypted,
        iv: iv.toString('hex'),
        tag: tag.toString('hex')
    };
}

async function decrypt(encryptedData, ivHex, tagHex, key) {
    const iv = Buffer.from(ivHex, 'hex');
    const tag = Buffer.from(tagHex, 'hex');

    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);

    let decrypted = decipher.update(encryptedData, 'hex', 'utf8');
    decrypted += decipher.final('utf8');

    return decrypted;
}

async function getUser(username) {
    const result = await pool.query(
        'SELECT * FROM users WHERE username = $1',
        [username]
    );

    return result.rows[0];
}

async function createUser(username, password) {
    const salt = crypto.randomBytes(16);
    const hashed_password = await hashPassword(password);

    await pool.query(
        `
        INSERT INTO users (username, master_pw, salt)
        VALUES ($1, $2, $3)
        `,
        [username, hashed_password, salt.toString('hex')]
    );
}


async function getEntries(userId) {
    const result = await pool.query(
        `
        SELECT id, encrypted_data, iv_hex, tag_hex
        FROM entries
        WHERE user_id = $1
        ORDER BY id ASC
        `,
        [userId]
    );

    return result.rows;
}

async function createEntry(userId, encrypted) {
    await pool.query(
        `
        INSERT INTO entries (user_id, encrypted_data, iv_hex, tag_hex)
        VALUES ($1, $2, $3, $4)
        `,
        [
        userId,
        encrypted.encryptedData,
        encrypted.iv,
        encrypted.tag
        ]
    );
}

async function delete_entry(userId, entryId) {
    await pool.query(
        `
        DELETE FROM entries
        WHERE user_id = $1 AND id = $2
        `,
        [userId, entryId]
    );
}

routes.post('/create_user', async (req, res) => {
    const username = req.body.username;
    const password = req.body.password;

    const user = await getUser(username);

    if (user) {
        return res.sendStatus(409);
    }

    await createUser(username, password);

    return res.sendStatus(201);
});

routes.post('/delete_entry', async (req, res) => {
    const username = req.body.username;
    let user = await getUser(username);
    const password = req.body.password;
    if (!user) {
        return res.sendStatus(404);
    }
    
    const validation = await argon2.verify(user.master_pw, password);
    if (!validation) {
        return res.sendStatus(401);
    }

    const entryId = req.body.entry_id;

    await delete_entry(user.id, entryId);

    return res.sendStatus(200);
});

routes.post('/get_entries', async (req, res) => {
    const username = req.body.username;
    const user = await getUser(username);
    const password = req.body.password;
    
    if (!user) {
        return res.sendStatus(401);
    }

    const validation = await argon2.verify(user["master_pw"], password);
    if (!validation) {
        return res.sendStatus(404);
    }

    const crypto_key = await getCryptoKey(password, Buffer.from(user.salt, 'hex'));
    
    const entries = await getEntries(user.id);

    let decrypted_data = [];
    for (const entry of entries) {
        const decrypted_entry = await decrypt(
        entry.encrypted_data,
        entry.iv_hex,
        entry.tag_hex,
        crypto_key
        );

        const parsed_entry = JSON.parse(decrypted_entry);

        parsed_entry.id = entry.id;

        decrypted_data.push(parsed_entry);
    }
    return res.status(200).json(decrypted_data);
});

routes.post('/create_entry', async (req, res) => {
    const username = req.body.username;
    let user = await getUser(username);
    const password = req.body.password;
    if (!user) {
        return res.sendStatus(404);
    }

    const validation = await argon2.verify(user.master_pw, password);
    if (!validation) {
        return res.sendStatus(401);
    }

    const crypto_key = await getCryptoKey(
        password, 
        Buffer.from(user.salt, 'hex')
    );

    const entry = {
        site: req.body.entry_site,
        username: req.body.entry_username,
        password: req.body.entry_password,
        notes: req.body.entry_notes,
    };

    const plaintext = JSON.stringify(entry);

    const encrypted = await encrypt(plaintext, crypto_key);

    await createEntry(user.id, encrypted)

    return res.sendStatus(201);
});

module.exports = routes;