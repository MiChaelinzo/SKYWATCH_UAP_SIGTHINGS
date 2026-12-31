"use client";

// Server-paginated sightings browser: search/filter and paging happen in
// /api/sightings (keyset cursor), not over a capped client-side slice.

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { DataTable } from '@/components/ui/data-table';

const DATASET_OPTIONS = [
  ['all', 'All datasets'], ['main', 'Main'], ['updb', 'UPDB'], ['hatch', 'HATCH'], ['geipan', 'GEIPAN'], ['bluebook', 'Blue Book'],
];

export function SightingsBrowser({ dataset: initialDataset, columns, searchPlaceholder }) {
  const [dataset, setDataset] = useState(initialDataset);
  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(null);
  const [nextCursor, setNextCursor] = useState(null);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(null);
  const requestId = useRef(0);

  const fetchPage = useCallback(
    async (cursor, append, q) => {
      const id = ++requestId.current;
      if (append) setLoadingMore(true);
      else setLoading(true);
      try {
        const params = new URLSearchParams({ dataset, limit: '50' });
        if (q) params.set('q', q);
        if (cursor) params.set('cursor', cursor);
        const response = await fetch(`/api/sightings?${params.toString()}`);
        const data = await response.json();
        if (id !== requestId.current) return;
        if (!response.ok || data.status !== 'success') {
          throw new Error(data.error || 'Failed to load sightings');
        }
        setRows((prev) => (append ? [...prev, ...data.rows] : data.rows));
        setTotal(data.total);
        setNextCursor(data.nextCursor);
        setError(null);
      } catch (err) {
        if (id === requestId.current) setError(err.message);
      } finally {
        if (id === requestId.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [dataset]
  );

  useEffect(() => {
    const timer = setTimeout(() => fetchPage(null, false, query.trim()), 400);
    return () => clearTimeout(timer);
  }, [query, fetchPage]);

  return (
    <div className="p-8">
      <div className="flex flex-wrap items-center gap-4 mb-4">
        <input
          className="w-full md:max-w-md px-4 py-2 bg-transparent border border-cyber-cyan/40 text-white font-sharetech placeholder:text-gray-500 focus:outline-none focus:border-cyber-cyan"
          placeholder={searchPlaceholder}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
{initialDataset === 'all' && (
          <select aria-label="Dataset" value={dataset} onChange={(e) => setDataset(e.target.value)} className="px-3 py-2 bg-transparent border border-cyber-cyan/40 text-white font-sharetech focus:outline-none focus:border-cyber-cyan">
            {DATASET_OPTIONS.map(([value, label]) => <option key={value} value={value} className="bg-black">{label}</option>)}
          </select>
        )}
        <span className="text-xs font-sharetech text-gray-400 uppercase tracking-widest">
          {total == null
            ? 'Counting records…'
            : `${rows.length.toLocaleString()} of ${total.toLocaleString()} records`}
        </span>
      </div>

      {error ? (
        <p className="text-cyber-pink font-sharetech">{error}</p>
      ) : loading ? (
        <div className="flex flex-col h-full space-y-2">
          {['h-10', 'h-12', 'h-12', 'h-12', 'h-12', 'h-12'].map((classes, index) => (
            <Skeleton key={index} className={`${classes} bg-cyber-gray`} />
          ))}
        </div>
      ) : (
        <>
          <DataTable columns={columns} data={rows} hideSearch />
          {nextCursor && (
            <div className="grid place-items-center mt-6">
              <button
                className="cyber-btn"
                disabled={loadingMore}
                onClick={() => fetchPage(nextCursor, true, query.trim())}
              >
                {loadingMore ? 'Loading…' : 'Load more records'}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
