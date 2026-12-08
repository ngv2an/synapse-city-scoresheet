// The backend is one Apps Script project made of these .gs files, loaded into one global
// scope. Tests load them the same way: all of them, joined, in one context.
const fs = require('fs');
const path = require('path');

const FILES = ['Code.gs', 'Contest.gs', 'XxteaToken.gs', 'Submit.gs', 'Photo.gs', 'Logs.gs', 'Ranking.gs'];

function read(file) {
  return fs.readFileSync(path.join(__dirname, file), 'utf8');
}

/** Every file of the project, joined in FILES order. */
function backendSource() {
  return FILES.map(read).join('\n');
}

module.exports = { FILES, read, backendSource };
