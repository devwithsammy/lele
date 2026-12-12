'use client';

import { useState, type FormEvent } from 'react';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4015';

export function WaitlistForm() {
  const [status, setStatus] = useState<'idle' | 'sending' | 'done' | 'error'>('idle');
  const [message, setMessage] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setStatus('sending');
    setMessage('');

    try {
      const response = await fetch(`${API_URL}/api/waitlist`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: form.get('email'), website: form.get('website') }),
        signal: AbortSignal.timeout(10_000),
      });
      const data = await response.json().catch(() => ({}));
      setStatus(response.ok ? 'done' : 'error');
      setMessage(data.message ?? 'Something went wrong.');
    } catch {
      setStatus('error');
      setMessage('Could not reach the server. Please try again.');
    }
  }

  if (status === 'done') {
    return <p className="success" role="status">{message}</p>;
  }

  return (
    <form onSubmit={submit}>
      <div className="row">
        <label htmlFor="email" className="sr-only">Email address</label>
        <input id="email" name="email" type="email" placeholder="you@example.com" autoComplete="email" maxLength={254} required />
        <input name="website" type="text" className="trap" tabIndex={-1} autoComplete="off" aria-hidden="true" />
        <button type="submit" disabled={status === 'sending'}>
          {status === 'sending' ? 'Joining…' : 'Join the waitlist'}
        </button>
      </div>
      <p className="hint" role="status">{message || 'We will only use your email to send news about this launch.'}</p>
    </form>
  );
}
