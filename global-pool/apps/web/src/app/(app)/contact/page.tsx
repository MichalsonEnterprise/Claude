import type { Metadata } from 'next';

import { ContactPage } from '@/components/info/contact-page';

export const metadata: Metadata = {
  title: 'Contact (DEMO)',
  description: 'Send a message from the contact form. DEMO build: the message is stored but nobody reads this inbox.',
};

/** PUB-15 */
export default function ContactRoute() {
  return <ContactPage />;
}
