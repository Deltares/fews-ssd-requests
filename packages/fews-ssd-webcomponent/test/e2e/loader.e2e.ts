import { defineCustomElements } from '../../loader'
import { describeDisplay } from './displayCases'

// The build that applications use, so `npm run build` comes first
describeDisplay('schematic-status-display of the loader', () => defineCustomElements())
