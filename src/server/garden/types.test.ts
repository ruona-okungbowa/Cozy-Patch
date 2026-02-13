/**
 * Basic tests for core data types and constants
 */

import { describe, it, expect } from 'vitest';
import { PLANT_COLORS, ZONES } from './types';

describe('Garden Types', () => {
  describe('PLANT_COLORS', () => {
    it('should define colors for all plant types', () => {
      expect(PLANT_COLORS.Sunflower).toBe('#FFD700');
      expect(PLANT_COLORS.Rose).toBe('#FF1744');
      expect(PLANT_COLORS.Daisy).toBe('#FFFFFF');
      expect(PLANT_COLORS.Tulip).toBe('#E91E63');
      expect(PLANT_COLORS.Lavender).toBe('#9C27B0');
      expect(PLANT_COLORS.Wildflower).toBe('#4CAF50');
    });
  });

  describe('ZONES', () => {
    it('should define exactly 10 zones', () => {
      expect(ZONES).toHaveLength(10);
    });

    it('should define 4 FlowerBed zones with 12 capacity each', () => {
      const flowerBeds = ZONES.filter((z) => z.type === 'FlowerBed');
      expect(flowerBeds).toHaveLength(4);
      flowerBeds.forEach((zone) => {
        expect(zone.capacity).toBe(12);
      });
    });

    it('should define 2 VegetablePatch zones with 8 capacity each', () => {
      const vegPatches = ZONES.filter((z) => z.type === 'VegetablePatch');
      expect(vegPatches).toHaveLength(2);
      vegPatches.forEach((zone) => {
        expect(zone.capacity).toBe(8);
      });
    });

    it('should define 2 DecorationArea zones with 15 capacity each', () => {
      const decorationAreas = ZONES.filter((z) => z.type === 'DecorationArea');
      expect(decorationAreas).toHaveLength(2);
      decorationAreas.forEach((zone) => {
        expect(zone.capacity).toBe(15);
      });
    });

    it('should define 2 MessageGarden zones with 20 capacity each', () => {
      const messageGardens = ZONES.filter((z) => z.type === 'MessageGarden');
      expect(messageGardens).toHaveLength(2);
      messageGardens.forEach((zone) => {
        expect(zone.capacity).toBe(20);
      });
    });
  });
});
