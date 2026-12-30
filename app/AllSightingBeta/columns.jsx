"use client";

import { DataTableColumnHeader } from '@/components/ui/data-table-column-header';

export const dataTableColumns = [
    {
        accessorKey: 'date',
        header: ({ column }) => (
            <DataTableColumnHeader column={column} title='Event Date' />
        ),
    },
    {
        accessorKey: 'city',
        header: ({ column }) => (
            <DataTableColumnHeader column={column} title='City' />
        ),
    },
    {
        accessorKey: 'district',
        header: ({ column }) => (
            <DataTableColumnHeader column={column} title='District' />
        ),
    },
    {
        accessorKey: 'country',
        header: ({ column }) => (
            <DataTableColumnHeader column={column} title='Country' />
        ),
    },
    {
        accessorKey: 'description',
        header: ({ column }) => (
            <DataTableColumnHeader column={column} title='Description' />
        ),
    },
    {
        accessorKey: 'source',
        header: ({ column }) => (
            <DataTableColumnHeader column={column} title='Source' />
        ),
    },
    {
        accessorKey: 'latitude',
        header: ({ column }) => (
            <DataTableColumnHeader column={column} title='Latitude' />
        ),
    },
    {
        accessorKey: 'longitude',
        header: ({ column }) => (
            <DataTableColumnHeader column={column} title='Longitude' />
        ),
    },
];
