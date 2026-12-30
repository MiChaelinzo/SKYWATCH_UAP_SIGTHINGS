"use client";

import { DataTableColumnHeader } from '@/components/ui/data-table-column-header';

const col = (accessorKey, title) => ({
    accessorKey,
    header: ({ column }) => <DataTableColumnHeader column={column} title={title} />,
});

export const dataTableColumns = [
    col('datasetLabel', 'Dataset / Source'),
    col('date', 'Date'),
    col('city', 'City'),
    col('location', 'Location'),
    col('country', 'Country'),
    col('shape', 'Shape / Type'),
    col('description', 'Description'),
];
