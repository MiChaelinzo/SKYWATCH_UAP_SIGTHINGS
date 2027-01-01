"use client"

import React, { useEffect, useRef, useState } from 'react';

const PLAN_ID = 'P-8JR17444WV470191WNM3PAGQ';
const CLIENT_ID = 'BAAIjSPUMdyjyttrDRtmR_5UGMbG5Do8RC9m6ybkXrjCyNGwfpf6HQtQRUweyyli4jYpGXPiZDLRyHaEsE';
const CONTAINER_ID = `paypal-button-container-${PLAN_ID}`;

export default function PayPalSubscribe() {
    const rendered = useRef(false);
    const [subscriptionId, setSubscriptionId] = useState('');
    const [error, setError] = useState('');
    const [email, setEmail] = useState('');
    const [code, setCode] = useState('');
    const [claiming, setClaiming] = useState(false);

    useEffect(() => {
        if (rendered.current) return;
        rendered.current = true;
        const render = () => {
            if (!window.paypal?.Buttons) { setError('PayPal button could not load. Refresh and try again.'); return; }
            window.paypal.Buttons({
                style: { shape: 'rect', color: 'gold', layout: 'vertical', label: 'subscribe' },
                createSubscription: (data, actions) => actions.subscription.create({ plan_id: PLAN_ID }),
                onApprove: (data) => setSubscriptionId(data.subscriptionID || ''),
                onError: () => setError('PayPal checkout hit an error. No subscription was confirmed here — check PayPal before retrying.'),
            }).render(`#${CONTAINER_ID}`).catch(() => setError('PayPal button could not load. Refresh and try again.'));
        };
        if (window.paypal?.Buttons) { render(); return; }
        const script = document.createElement('script');
        script.src = `https://www.paypal.com/sdk/js?client-id=${CLIENT_ID}&vault=true&intent=subscription`;
        script.dataset.sdkIntegrationSource = 'button-factory';
        script.onload = render;
        script.onerror = () => setError('PayPal button could not load. Refresh and try again.');
        document.body.appendChild(script);
    }, []);

    return (
        <div className="max-w-md mx-auto">
            <div id={CONTAINER_ID}></div>
            {error && <p className="text-cyber-pink font-rajdhani mt-3">{error}</p>}
            {subscriptionId && (
                <div className="border border-cyber-cyan/40 p-4 mt-4 text-left">
                    <p className="text-cyber-cyan font-orbitron uppercase tracking-wider text-sm mb-2">Subscription confirmed</p>
                    <p className="text-gray-300 font-rajdhani">Subscription ID: <span className="font-sharetech text-cyber-yellow break-all">{subscriptionId}</span></p>
                    <p className="text-gray-400 font-rajdhani mt-2">Enter your PayPal email to claim your unique Pro code for Map, News and Sentinel Pro. Claiming again rotates the code and invalidates the old one.</p>
                    {!code && (
                        <form className="mt-3 space-y-3" onSubmit={async (e) => {
                            e.preventDefault(); setClaiming(true); setError('');
                            try {
                                const r = await fetch('/api/pro/claim', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ subscriptionId, email }) });
                                const d = await r.json().catch(() => ({}));
                                if (r.ok && d.code) { setCode(d.code); localStorage.setItem('skywatch-pro-code', d.code); }
                                else setError(d.error || 'Could not claim a code right now.');
                            } catch { setError('Could not claim a code right now.'); }
                            setClaiming(false);
                        }}>
                            <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="PayPal email"
                                className="w-full bg-cyber-darker border border-cyber-cyan/30 px-4 py-3 text-gray-200 font-sharetech" />
                            <button type="submit" disabled={claiming} className="border border-cyber-cyan/60 text-cyber-cyan px-6 py-2 font-sharetech uppercase tracking-widest text-sm hover:bg-cyber-cyan/10 disabled:opacity-50">
                                {claiming ? 'Claiming…' : 'Claim my Pro code'}
                            </button>
                        </form>
                    )}
                    {code && <p className="text-gray-300 font-rajdhani mt-3">Your unique Pro code: <span className="font-sharetech text-cyber-yellow break-all">{code}</span><br />Saved on this device. Keep it private — it is tied to your subscription.</p>}
                </div>
            )}
        </div>
    );
}
