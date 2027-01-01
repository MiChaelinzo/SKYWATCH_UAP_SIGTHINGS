"use client"

import React, { useEffect, useRef, useState } from 'react';

const PLAN_ID = 'P-8JR17444WV470191WNM3PAGQ';
const CLIENT_ID = 'BAAIjSPUMdyjyttrDRtmR_5UGMbG5Do8RC9m6ybkXrjCyNGwfpf6HQtQRUweyyli4jYpGXPiZDLRyHaEsE';
const CONTAINER_ID = `paypal-button-container-${PLAN_ID}`;

export default function PayPalSubscribe() {
    const rendered = useRef(false);
    const [subscriptionId, setSubscriptionId] = useState('');
    const [error, setError] = useState('');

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
                    <p className="text-gray-400 font-rajdhani mt-2">Send this ID and your PayPal email to Michael via Instagram @michaelinzo_tech_cyborgs to receive your Pro access code for Map, News and Sentinel Pro.</p>
                </div>
            )}
        </div>
    );
}
