"use client";

import React, { useEffect, useState } from 'react';
import ProGate from '../../components/ProGate';

function ReleaseCard({ item }) {
  const title = item.title || item.name || item.programme || item.program || 'Untitled release';
  const meta = [item.agency || item.organisation || item.organization, item.country, item.date, item.period, item.type]
    .filter(Boolean)
    .join(' · ');
  return (
    <article className="cyber-card p-5">
      <h3 className="text-lg font-rajdhani font-bold text-cyber-cyan">{title}</h3>
      {meta && (
        <p className="text-xs font-sharetech text-gray-500 uppercase tracking-widest mt-1">{meta}</p>
      )}
      {(item.summary || item.description) && (
        <p className="text-gray-400 font-rajdhani mt-2 leading-relaxed">{item.summary || item.description}</p>
      )}
      {item.url && (
        <a
          href={item.url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-block mt-3 text-sm font-sharetech text-cyber-yellow hover:text-glow-yellow uppercase tracking-widest"
        >
          Official source →
        </a>
      )}
    </article>
  );
}

export default function Page() {
  const [releases, setReleases] = useState([]);
  const [programmes, setProgrammes] = useState([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      setLoading(true);
      const params = query.trim() ? `?q=${encodeURIComponent(query.trim())}` : '';
      fetch(`/api/official${params}`)
        .then((response) => response.json())
        .then((data) => {
          if (data.status !== 'success') throw new Error(data.error || 'Failed to load official releases');
          setReleases(data.releases || []);
          setProgrammes(data.programmes || []);
          setError(null);
        })
        .catch((err) => setError(err.message))
        .finally(() => setLoading(false));
    }, 400);
    return () => clearTimeout(timer);
  }, [query]);

  return (
    <div className="md:mx-28 mx-4 text-gray-200 pt-10 pb-12">
      <div className="flex items-center gap-2 mb-2">
        <span className="status-online"></span>
        <span className="text-xs font-sharetech text-cyber-cyan uppercase tracking-[0.3em]">Declassified &amp; Official</span>
      </div>
      <h1 className="text-4xl md:text-5xl font-orbitron font-bold text-cyber-yellow text-glow-yellow">
        OFFICIAL RELEASES
      </h1>
      <p className="text-gray-400 font-rajdhani text-lg mt-3 max-w-3xl leading-relaxed">
        Government UAP file releases, reports and programmes from official sources — Pentagon PURSUE tranches,
        National Archives RG 615, AARO reports, France&apos;s GEIPAN, the UK MoD files and more, each linked to its official source.
      </p>

      <div className="mt-6"><ProGate title="Official Releases">
      <input
        className="w-full md:max-w-md px-4 py-2 mt-6 bg-transparent border border-cyber-cyan/40 text-white font-sharetech placeholder:text-gray-500 focus:outline-none focus:border-cyber-cyan"
        placeholder="Search agency, country or release"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />

      {error ? (
        <p className="text-cyber-pink font-sharetech mt-6">{error}</p>
      ) : loading ? (
        <p className="text-gray-500 font-sharetech mt-6 uppercase tracking-widest text-xs">Loading official records…</p>
      ) : (
        <>
          <h2 className="text-sm font-sharetech text-cyber-yellow uppercase tracking-[0.3em] mt-10 mb-4">
            Releases ({releases.length})
          </h2>
          {releases.length ? (
            <div className="grid md:grid-cols-2 gap-4">
              {releases.map((item, i) => (
                <ReleaseCard key={item.slug || i} item={item} />
              ))}
            </div>
          ) : (
            <p className="text-gray-500 font-rajdhani">No official releases matched.</p>
          )}

          <h2 className="text-sm font-sharetech text-cyber-pink uppercase tracking-[0.3em] mt-12 mb-4">
            Government programmes ({programmes.length})
          </h2>
          {programmes.length ? (
            <div className="grid md:grid-cols-2 gap-4">
              {programmes.map((item, i) => (
                <ReleaseCard key={item.slug || item.id || i} item={item} />
              ))}
            </div>
          ) : (
            <p className="text-gray-500 font-rajdhani">No government programmes matched.</p>
          )}
        </>
      )}
      </ProGate></div>
    </div>
  );
}
