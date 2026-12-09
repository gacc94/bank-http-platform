import type { Routes } from '@angular/router';

import { AccountDetailPage } from './presentation/pages/account-detail/account-detail';
import { AccountsListPage } from './presentation/pages/accounts-list/accounts-list';

export const routes: Routes = [
    { path: '', pathMatch: 'full', redirectTo: 'accounts' },
    { path: 'accounts', component: AccountsListPage },
    { path: 'accounts/:id', component: AccountDetailPage },
    { path: '**', redirectTo: 'accounts' },
];
