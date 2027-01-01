"use client"

import React, { useEffect, useState } from 'react';
import Link from 'next/link';

export default function ProGate({ title = 'Pro feature', children }) {
    const [state, setState] = useState('checking');
    const [code, setCode] = useState('');
    const [error, setError] = useState('');

    const verify = async (value) => {
        if (!value) { setState('locked'); return; }
        try {
            const r = await fetch('/api/pro/verify', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ code: value }),
            });
            const d = await r.json().catch(() => ({}));
            if (r.ok && d.ok) {
                localStorage.setItem('skywatch-pro-code', value);
                setState('unlocked');
            } else {
                setState('locked');
                setError(d.error || 'That code was not accepted.');
            }
        } catch {
            setState('locked');
            setError('Could not verify right now. Try again shortly.');
        }
    };

    useEffect(() => {
        const saved = localStorage.getItem('skywatch-pro-code') || '';
        setCode(saved);
        verify(saved);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    if (state === 'checking') {
        return <div className="cyber-card p-6 text-center text-gray-400 font-sharetech uppercase tracking-widest text-sm animate-pulse">Checking Pro access…</div>;
    }
    if (state === 'unlocked') return children;

    return (
        <div className="cyber-card p-6 max-w-xl mx-auto text-center">
            <div className="text-xs font-sharetech text-cyber-pink uppercase tracking-[0.3em] mb-2">SKYWATCH Pro</div>
            <h2 className="text-2xl font-orbitron text-cyber-yellow uppercase tracking-wider mb-3">{title} is Pro only</h2>
            <p className="text-gray-400 font-rajdhani text-lg mb-4">
                Subscribe for <strong className="text-cyber-cyan">$4.99/month</strong> to unlock the Global Map, News Feed and Sentinel Pro AI. Cancel anytime via PayPal.
            </p>
            <Link href="/Pro" className="inline-block border border-cyber-pink/60 text-cyber-pink px-6 py-3 font-sharetech uppercase tracking-widest text-sm hover:bg-cyber-pink/10 mb-6">
                Subscribe on Pro page
            </Link>
            <form onSubmit={(e) => { e.preventDefault(); setError(''); setState('checking'); verify(code.trim()); }} className="space-y-3">
                <label className="block text-gray-500 font-sharetech text-xs uppercase tracking-widest">Already subscribed? Enter your Pro code</label>
                <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="Pro access code"
                    className="w-full bg-cyber-darker border border-cyber-cyan/30 px-4 py-3 text-gray-200 font-sharetech text-center" />
                <button type="submit" className="border border-cyber-cyan/60 text-cyber-cyan px-6 py-2 font-sharetech uppercase tracking-widest text-sm hover:bg-cyber-cyan/10">Unlock</button>
                {error && <p className="text-cyber-pink font-rajdhani">{error}</p>}
            </form>
        </div>
    );
}
