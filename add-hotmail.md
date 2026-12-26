# Add a second Hotmail

Run in PowerShell 7 from the repository root.

**1. Connect** (`hotmail2` is the new mailbox name)

```powershell
az login
.\script\register-outlook.ps1 -Name hotmail2
```

In the browser, choose **Use another account** and sign in with your second Hotmail.

**2. Publish**

```powershell
.\deploy\publish-func.ps1
```

**3. Pull the mail**

```powershell
$key = az functionapp keys list -g rg-my-agenda -n func-myag --query functionKeys.default -o tsv
Invoke-RestMethod -Method Post "https://func-myag.azurewebsites.net/api/pull?account=hotmail2" -Headers @{ "x-functions-key" = $key }
```

**4. Check:** reload <https://web-myag.azurewebsites.net> and select `hotmail2` in the mailbox filter.
