
const webPush = require('web-push');
const PushSubscription = require('../models/PushSubscription');

async function sendPushNotification(subscription, payload) {
  try {
    await webPush.sendNotification(subscription, payload);
  } catch (err) {
    if (err.statusCode === 410) { // Gone
      await PushSubscription.deleteOne({ subscription });
    }
    console.error('Push error:', err);
  }
}

module.exports = { sendPushNotification };