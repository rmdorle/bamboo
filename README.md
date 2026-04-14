# Bamboo — Digital Savings Circle Platform

A digital ROSCA (Rotating Savings and Credit Association) platform built for Liberia.

## Structure

```
apps/
  web/       — React + TypeScript (Vite)
  mobile/    — React Native (Expo)
packages/
  shared/    — Shared types and utilities
```

## Getting Started

```bash
pnpm install
pnpm dev:web
```

## Development

This project uses pnpm workspaces. All packages are managed from the root.

```bash
pnpm lint       # Run ESLint
pnpm format     # Run Prettier
```
