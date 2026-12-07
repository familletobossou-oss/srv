const WebSocket = require('ws');
const os = require('os');
const crypto = require('crypto');

const PORT = 8765;
const MAX_DEVICES = 3;

const FAMILIES = {
  '1': (lastOctet) => `192.168.1.${lastOctet}`,
  '2': (lastOctet) => `192.168.0.${lastOctet}`,
  '3': (lastOctet) => `10.0.0.${lastOctet}`,
  '4': (lastOctet) => `172.20.10.${lastOctet}`
};

function getPrimaryLocalIP() {
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name]) {
      if (net.family === 'IPv4' && !net.internal) {
        return net.address;
      }
    }
  }
  return '192.168.1.1';
}

function encodeCodeFromIP(ip, pin) {
  const parts = ip.split('.').map(Number);
  const lastThreeDigits = String(parts[3] || 1).padStart(3, '0');

  let familyDigit = '1';
  if (ip.startsWith('192.168.0.')) familyDigit = '2';
  else if (ip.startsWith('10.0.0.')) familyDigit = '3';
  else if (ip.startsWith('172.20.10.')) familyDigit = '4';

  return `${familyDigit}${lastThreeDigits}${pin}`;
}

const localIP = getPrimaryLocalIP();
const sessionPin = String(crypto.randomInt(1000, 9999));
const PAIRING_CODE = encodeCodeFromIP(localIP, sessionPin);

const wss = new WebSocket.Server({ host: '0.0.0.0', port: PORT });
const slots = { 1: null, 2: null, 3: null };

function getFreeSlot() {
  for (let i = 1; i <= MAX_DEVICES; i++) {
    if (!slots[i]) return i;
  }
  return null;
}

console.log('=======================================================');
console.log('IP LOCALE DÉTECTÉE :', localIP);
console.log('CODE DE LIAISON (8 CHIFFRES) :', PAIRING_CODE);
console.log('3 derniers chiffres de l’IP encodés :', PAIRING_CODE.slice(1, 4));
console.log('Capacité max : 3 téléphones / 3 manettes');
console.log('=======================================================');

wss.on('connection', (ws, req) => {
  let assignedSlot = null;
  let authenticated = false;

  ws.on('message', (rawData) => {
    try {
      const data = JSON.parse(rawData.toString());

      if (data.type === 'pair') {
        const code = String(data.code || '').trim();
        if (code !== PAIRING_CODE) {
          ws.send(JSON.stringify({ type: 'error', message: 'Code à 8 chiffres invalide' }));
          return;
        }

        const slot = getFreeSlot();
        if (!slot) {
          ws.send(JSON.stringify({ type: 'error', message: '3 téléphones déjà connectés' }));
          return;
        }

        assignedSlot = slot;
        authenticated = true;
        slots[slot] = { ws, ip: req.socket.remoteAddress, controller: data.controller || null };

        console.log(`[TÉLÉPHONE ${slot}] Connecté (${req.socket.remoteAddress})`);
        ws.send(JSON.stringify({ type: 'paired', slot }));
        return;
      }

      if (!authenticated || !assignedSlot) return;

      if (data.type === 'controller_info') {
        slots[assignedSlot].controller = data.controller || null;
        console.log(`[TÉLÉPHONE ${assignedSlot}] Manette : ${data.controller || 'aucune'}`);
        return;
      }

      if (data.action === 'point') {
        console.log(`[TÉLÉPHONE ${assignedSlot} | MANETTE ${assignedSlot}] >>> +${data.value} POINT(S) <<<`);
      } else if (data.action === 'stop_match') {
        console.log(`[TÉLÉPHONE ${assignedSlot} | MANETTE ${assignedSlot}] >>> DEMANDE D'ARRÊT DU MATCH <<<`);
      }

      ws.send(JSON.stringify({ type: 'ack', slot: assignedSlot, action: data.action, value: data.value }));
    } catch (err) {
      console.error('Message invalide :', rawData.toString());
    }
  });

  ws.on('close', () => {
    if (assignedSlot) {
      console.log(`[TÉLÉPHONE ${assignedSlot}] Déconnecté`);
      slots[assignedSlot] = null;
    }
  });
});
