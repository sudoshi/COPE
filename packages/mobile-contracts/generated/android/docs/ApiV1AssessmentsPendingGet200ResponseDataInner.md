
# ApiV1AssessmentsPendingGet200ResponseDataInner

## Properties
| Name | Type | Description | Notes |
| ------------ | ------------- | ------------- | ------------- |
| **scale** | [**inline**](#Scale) |  |  |
| **daysOverdue** | **kotlin.Int** |  |  |
| **intervalDays** | **kotlin.Int** |  |  |
| **patientTitle** | **kotlin.String** |  |  |
| **patientDescription** | **kotlin.String** |  |  |
| **clinicianLabel** | **kotlin.String** |  |  |
| **clinicianDescription** | **kotlin.String** |  |  |
| **sensitiveIntro** | **kotlin.String** |  |  |
| **requestId** | [**java.util.UUID**](java.util.UUID.md) |  |  [optional] |
| **requestedAt** | [**java.time.OffsetDateTime**](java.time.OffsetDateTime.md) |  |  [optional] |
| **requestedByDisplay** | **kotlin.String** |  |  [optional] |
| **clinicianNote** | **kotlin.String** |  |  [optional] |


<a id="Scale"></a>
## Enum: scale
| Name | Value |
| ---- | ----- |
| scale | PHQ-9, GAD-7, ASRM, ISI, C-SSRS, WHODAS, QIDS-SR |



