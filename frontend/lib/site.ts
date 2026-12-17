/** All landing page copy and links. Links come from frontend/.env and are hidden when empty. */
export const site = {
  name: 'Lele',
  tagline: 'iPhone to PC, without the cable.',
  description:
    'Scan a code, pick your photos, and they land on your computer. Files go straight across your own Wi-Fi, and there is nothing to install on the phone.',
  coffeeUrl: process.env.NEXT_PUBLIC_BUYMEACOFFEE_URL?.trim(),
  downloadUrl: process.env.NEXT_PUBLIC_DOWNLOAD_URL?.trim(),
  steps: [
    { title: 'Scan', text: 'Open Lele on your PC and point the iPhone camera at the code. Safari opens, ready to connect.' },
    { title: 'Allow', text: 'Your PC asks whether to let the phone in. Nothing connects until you click Allow.' },
    { title: 'Pick', text: 'Choose photos, videos or files on the phone. They arrive in your Downloads folder.' },
  ],
  facts: [
    {
      title: 'They stay on your network',
      text: 'Files travel from phone to PC and nowhere else. There is no cloud and no account, and a transfer uses none of your internet data.',
    },
    {
      title: 'They arrive as they were sent',
      text: 'Lele never compresses anything. Every piece of a file is checked on arrival, then the whole file is checked again.',
    },
    {
      title: 'A dropped connection costs nothing',
      text: 'If the Wi-Fi cuts out or the phone locks halfway through a long video, the upload carries on from where it stopped.',
    },
    {
      title: 'They go back the other way too',
      text: 'Drop files into Lele on your PC and save them on the phone from Safari.',
    },
  ],
  needs: [
    { title: 'A Windows PC', text: 'Windows 10 or 11, with Node.js 22.13 or newer.' },
    { title: 'An iPhone', text: 'Safari is all it needs. Keep it open while files are sending.' },
    { title: 'The same network', text: 'Use your home Wi-Fi or your own hotspot, not public Wi-Fi, because transfers are not encrypted. It works without internet once installed.' },
  ],
};
