import { Routes } from '@angular/router';

export const routes: Routes = [
  {
    path: '',
    loadComponent: () => import('./launches/launch-list').then((m) => m.LaunchList),
  },
  {
    path: 'launches/:id',
    loadComponent: () => import('./launches/launch-view').then((m) => m.LaunchView),
  },
  {
    path: 'briefings',
    loadComponent: () => import('./launches/briefing-list').then((m) => m.BriefingList),
  },
  {
    path: 'briefings/:slug',
    loadComponent: () => import('./launches/briefing-view').then((m) => m.BriefingView),
  },
  {
    path: 'vehicles',
    loadComponent: () => import('./launches/rocket-list').then((m) => m.RocketList),
  },
  {
    path: 'vehicles/:id',
    loadComponent: () => import('./launches/vehicle-view').then((m) => m.VehicleView),
  },
  {
    path: 'people',
    loadComponent: () => import('./launches/people-list').then((m) => m.PeopleList),
  },
  {
    path: 'people/:key',
    loadComponent: () => import('./launches/person-view').then((m) => m.PersonView),
  },
  { path: '**', redirectTo: '' },
];
