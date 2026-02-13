/**
 * Tests for PlantSystem
 */

import { describe, it, expect } from 'vitest';
import { PlantSystem } from './PlantSystem';
import type { PlantType } from './types';

describe('PlantSystem', () => {
  const plantSystem = new PlantSystem();

  describe('createPlant', () => {
    it('should create a plant at Seed stage', () => {
      const plant = plantSystem.createPlant('Sunflower', 'testuser');

      expect(plant.type).toBe('Sunflower');
      expect(plant.stage).toBe('Seed');
      expect(plant.plantedBy).toBe('testuser');
      expect(plant.plantedAt).toBeGreaterThan(0);
      expect(plant.lastWatered).toBeGreaterThan(0);
    });

    it('should create plants for all plant types', () => {
      const plantTypes: PlantType[] = [
        'Sunflower',
        'Rose',
        'Daisy',
        'Tulip',
        'Lavender',
        'Wildflower',
      ];

      plantTypes.forEach((type) => {
        const plant = plantSystem.createPlant(type, 'testuser');
        expect(plant.type).toBe(type);
        expect(plant.stage).toBe('Seed');
      });
    });
  });

  describe('advanceGrowth', () => {
    it('should advance from Seed to Seedling', () => {
      const plant = plantSystem.createPlant('Rose', 'testuser');
      const advanced = plantSystem.advanceGrowth(plant);

      expect(advanced.stage).toBe('Seedling');
    });

    it('should advance through all growth stages', () => {
      let plant = plantSystem.createPlant('Tulip', 'testuser');

      plant = plantSystem.advanceGrowth(plant); // Seed -> Seedling
      expect(plant.stage).toBe('Seedling');

      plant = plantSystem.advanceGrowth(plant); // Seedling -> Growing
      expect(plant.stage).toBe('Growing');

      plant = plantSystem.advanceGrowth(plant); // Growing -> Blooming
      expect(plant.stage).toBe('Blooming');
      expect(plant.color).toBeDefined();

      plant = plantSystem.advanceGrowth(plant); // Blooming -> Mature
      expect(plant.stage).toBe('Mature');
      expect(plant.color).toBeDefined();
    });

    it('should not advance beyond Mature stage', () => {
      let plant = plantSystem.createPlant('Daisy', 'testuser');

      // Advance to Mature
      for (let i = 0; i < 4; i++) {
        plant = plantSystem.advanceGrowth(plant);
      }
      expect(plant.stage).toBe('Mature');

      // Try to advance again
      const stillMature = plantSystem.advanceGrowth(plant);
      expect(stillMature.stage).toBe('Mature');
    });

    it('should assign color when reaching Blooming stage', () => {
      let plant = plantSystem.createPlant('Lavender', 'testuser');

      // Advance to Blooming
      for (let i = 0; i < 3; i++) {
        plant = plantSystem.advanceGrowth(plant);
      }

      expect(plant.stage).toBe('Blooming');
      expect(plant.color).toBe('#9C27B0'); // Lavender color
    });
  });

  describe('canAdvance', () => {
    it('should return true for non-Mature plants', () => {
      const plant = plantSystem.createPlant('Wildflower', 'testuser');
      expect(plantSystem.canAdvance(plant)).toBe(true);
    });

    it('should return false for Mature plants', () => {
      let plant = plantSystem.createPlant('Sunflower', 'testuser');

      // Advance to Mature
      for (let i = 0; i < 4; i++) {
        plant = plantSystem.advanceGrowth(plant);
      }

      expect(plantSystem.canAdvance(plant)).toBe(false);
    });
  });

  describe('getColor', () => {
    it('should return correct color for each plant type', () => {
      const sunflower = plantSystem.createPlant('Sunflower', 'testuser');
      expect(plantSystem.getColor(sunflower)).toBe('#FFD700');

      const rose = plantSystem.createPlant('Rose', 'testuser');
      expect(plantSystem.getColor(rose)).toBe('#FF1744');

      const daisy = plantSystem.createPlant('Daisy', 'testuser');
      expect(plantSystem.getColor(daisy)).toBe('#FFFFFF');
    });
  });
});
