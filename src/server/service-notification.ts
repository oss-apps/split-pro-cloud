import { env } from '~/env';

/** Posts to Discord and says whether it was accepted. Throws if Discord can't be reached. */
export async function sendToDiscord(message: string): Promise<boolean> {
  if (!env.DISCORD_WEBHOOK_URL) {
    console.error('Discord webhook URL is not configured');
    return false;
  }

  const webhookUrl = env.DISCORD_WEBHOOK_URL;
  const response = await fetch(webhookUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ content: message }),
  });

  if (response.ok) {
    console.log('Message sent to Discord successfully.');
  } else {
    console.error('Failed to send message to Discord:', response.statusText);
  }

  return response.ok;
}
