# Collaborative Garden - Core System

This directory contains the core data models and systems for the Collaborative Garden feature.

## Structure

- **types.ts** - Core TypeScript interfaces and type definitions
- **GardenSystem.ts** - Manages the 15x15 garden grid and zone definitions
- **PlantSystem.ts** - Manages plant growth stages and types
- **StateManager.ts** - Handles Redis persistence and state management
- **index.ts** - Exports all garden modules

## Data Models

### Core Types

- `GardenGrid` - 15x15 grid structure with zones
- `Cell` - Individual cell in the garden
- `Zone` - Designated areas (FlowerBed, VegetablePatch, DecorationArea, MessageGarden)
- `Plant` - Plant entity with growth tracking
- `GrowthStage` - Seed, Seedling, Growing, Blooming, Mature
- `PlantType` - Sunflower, Rose, Daisy, Tulip, Lavender, Wildflower

### State Management

- `GardenState` - Complete garden state with versioning
- `PlayerActionState` - Player daily action tracking
- `PlayerStats` - Player statistics and progression
- `ActionRequest` - Player action requests
- `ActionResult` - Action processing results

## Testing

Tests are written using Vitest and include:

- Unit tests for core functionality
- Property-based tests (using fast-check) for correctness properties
- Integration tests for system interactions

Run tests:

```bash
npm test
```

Run type checking:

```bash
npm run type-check
```

## Requirements Validated

This implementation validates:

- Requirement 1.1: 15x15 garden grid structure
- Requirement 2.1: 5 growth stages for plants
- Requirement 2.3: 6 plant types supported

## Next Steps

See `.kiro/specs/collaborative-garden/tasks.md` for the complete implementation plan.
