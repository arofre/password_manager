'use strict';

const express = require('express');
const routes = express.Router();

const crypto = require('crypto');
const argon2 = require('argon2');
const fs = require('fs');
const path = require('path');

const data = JSON.parse(fs.readFileSync(path.join(__dirname, '../data/data.json')));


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

function getUser(username) {
    //todo turn into postgres
    return data[username];
}

async function createUser(username, password) {
    const salt = crypto.randomBytes(16);
    const hashed_password = await hashPassword(password);
    
    const user_entry = {
        "master_pw": hashed_password,
        "salt": salt.toString("hex"),
        "entries": []
    }
    data[username] = user_entry;
    
    fs.writeFileSync(
        path.join(__dirname, '../data/data.json'),
        JSON.stringify(data, null, 2)
    );
}

routes.post('/create_user', async (req, res) => {
    const username = req.body.username;
    const user = getUser(username);
    const password = req.body.password;
    if (user) {
        return res.sendStatus(409);
    }
    else {
        await createUser(username, password)
        return res.sendStatus(201)
    }
});

routes.post('/get_entries', async (req, res) => {
    const username = req.body.username;
    const user = getUser(username);
    const password = req.body.password;
    
    if (!user) {
        return res.sendStatus(401);
    }

    const validation = await argon2.verify(user["master_pw"], password);
    if (!validation) {
        return res.sendStatus(404);
    }

    const crypto_key = await getCryptoKey(password, Buffer.from(user.salt, 'hex'));

    let decrypted_data = [];
    for (const entry of user["entries"]) {
        const decrypted_entry = await decrypt(entry["encrypted_data"], entry["ivHex"], entry["tagHex"], crypto_key);
        decrypted_data.push(JSON.parse(decrypted_entry));
    }
    return res.status(200).json(decrypted_data);
});

routes.post('/create_entry', async (req, res) => {
    const username = req.body.username;
    let user = getUser(username);
    const password = req.body.password;
    if (!user) {
        return res.sendStatus(404);
    }

    const validation = await argon2.verify(user["master_pw"], password);
    if (!validation) {
        return res.sendStatus(401);
    }

    const crypto_key = await getCryptoKey(password, Buffer.from(user.salt, 'hex'));

    const entry = {
        site: req.body.entry_site,
        username: req.body.entry_username,
        password: req.body.entry_password,
        notes: req.body.entry_notes,
    };

    const plaintext = JSON.stringify(entry);

    const encrypted = await encrypt(plaintext, crypto_key);

    const encrypted_entry = {
        encrypted_data: encrypted.encryptedData,
        ivHex: encrypted.iv,
        tagHex: encrypted.tag
    };

    user["entries"].push(encrypted_entry);

    fs.writeFileSync(
        path.join(__dirname, '../data/data.json'),
        JSON.stringify(data, null, 2)
    );

    return res.sendStatus(201);
});

module.exports = routes;