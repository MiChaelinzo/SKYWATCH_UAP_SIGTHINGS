import React from 'react';

export const metadata = {
  title: 'Support SkyWatch UAP — Donate',
  description: 'Support the SkyWatch UAP sightings database and AI Sentinel with a voluntary PayPal donation.',
};

const PAYPAL = 'https://www.paypal.me/michaelinzo77';
const AMOUNTS = [5, 10, 25, 50];

export default function Page() {
  return (
    <div className="p-4 md:p-8 lg:p-12 bg-cyber-dark text-gray-200 min-h-screen flex flex-col">
      <header className="mb-8 text-center">
        <div className="flex items-center justify-center gap-2 mb-2">
          <span className="status-online"></span>
          <span className="text-xs font-sharetech text-cyber-pink uppercase tracking-[0.3em]">Support Transmission</span>
        </div>
        <h1 className="text-3xl md:text-4xl lg:text-5xl font-bold font-orbitron text-cyber-yellow text-glow-yellow">
          SUPPORT <span className="text-cyber-pink">SKYWATCH</span>
        </h1>
        <p className="text-gray-400 mt-3 font-rajdhani text-lg max-w-2xl mx-auto">
          SkyWatch is an independent UAP sightings database with an AI Sentinel, built and maintained by Michael.
          If it helped your research, a voluntary donation keeps the servers, database and AI running.
        </p>
      </header>

      <main className="flex-grow flex flex-col items-center gap-6">
        <section className="w-full max-w-2xl p-6 cyber-card text-center">
          <h2 className="text-xl font-orbitron font-semibold mb-4 text-cyber-cyan uppercase tracking-wider">
            <span className="text-cyber-pink mr-2">▸</span>Donate via PayPal
          </h2>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
            {AMOUNTS.map((amount) => (
              <a
                key={amount}
                href={`${PAYPAL}/${amount}`}
                target="_blank"
                rel="noopener noreferrer"
                className="px-4 py-3 border border-cyber-cyan/40 text-cyber-cyan font-orbitron font-bold hover:bg-cyber-cyan/10 hover:border-cyber-cyan transition-all"
              >
                ${amount}
              </a>
            ))}
          </div>
          <a
            href={PAYPAL}
            target="_blank"
            rel="noopener noreferrer"
            className="cyber-btn inline-block text-lg px-8 py-3"
          >
            Donate any amount
          </a>
          <p className="text-gray-500 mt-4 font-sharetech text-sm">
            paypal.me/michaelinzo77 — you will finish securely on PayPal. No account details are collected here.
          </p>
        </section>

        <section className="w-full max-w-2xl p-6 cyber-card">
          <h2 className="text-xl font-orbitron font-semibold mb-4 text-cyber-yellow uppercase tracking-wider">
            <span className="text-cyber-cyan mr-2">▸</span>What your support funds
          </h2>
          <ul className="space-y-3 font-rajdhani text-lg text-gray-300">
            <li><span className="text-cyber-yellow mr-2">▸</span>Hosting and the TiDB sightings database</li>
            <li><span className="text-cyber-yellow mr-2">▸</span>AI Sentinel chat and analysis features</li>
            <li><span className="text-cyber-yellow mr-2">▸</span>New maps, search tools and sighting reports</li>
          </ul>
          <p className="text-gray-500 mt-4 text-sm font-sharetech">
            Donations are voluntary support for an independent project, not a charitable contribution.
            Thank you for keeping the watch going. 🛸
          </p>
        </section>
      </main>

      <footer className="mt-8 text-center text-gray-600 border-t border-cyber-yellow/10 pt-4">
        <p className="text-xs font-sharetech uppercase tracking-widest">
          &copy; {new Date().getFullYear()} SkyWatch Project // All Systems Operational
        </p>
      </footer>
    </div>
  );
}
