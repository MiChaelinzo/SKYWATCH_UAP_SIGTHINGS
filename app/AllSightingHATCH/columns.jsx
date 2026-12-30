"use client";

import { DataTableColumnHeader } from '@/components/ui/data-table-column-header';

export const dataTableColumns = [
    {
        accessorKey: 'date',
        header: ({ column }) => (
            <DataTableColumnHeader column={column} title='Date' />
        ),
    },
    {
        accessorKey: 'time',
        header: ({ column }) => (
            <DataTableColumnHeader column={column} title='Time' />
        ),
    },
    {
        accessorKey: 'location',
        header: ({ column }) => (
            <DataTableColumnHeader column={column} title='Location' />
        ),
    },
    {
        accessorKey: 'type',
        header: ({ column }) => (
            <DataTableColumnHeader column={column} title='Type' />
        ),
    },
    {
        accessorKey: 'desc',
        header: ({ column }) => (
            <DataTableColumnHeader column={column} title='Description' />
        ),
    },
    {
        accessorKey: 'ref',
        header: ({ column }) => (
            <DataTableColumnHeader column={column} title='Reference' />
        ),
    },
    {
        accessorKey: 'source',
        header: ({ column }) => (
            <DataTableColumnHeader column={column} title='Source' />
        ),
    },
];
